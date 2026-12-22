import { type Call, type CallParticipant, type Prisma, prisma } from "@teamhub/db";
import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership, nextSeq } from "./conversations";
import { DomainError, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { messageInclude, toMessageDTO } from "./message-dto";
import { notifyUser } from "./notifications";
import type { CallDTO, CallJoinDTO } from "./realtime-types";

/** Joining tokens only need to last until the browser connects; the session then stays up. */
const TOKEN_TTL = "10m";
/** A direct call nobody answers is ended after this long. */
export const RING_TIMEOUT_MS = 60_000;

export interface LiveKitConfig {
  /** Address browsers connect to (wss://…). */
  url: string;
  /** Address this server uses for the room API (http://…). */
  apiUrl: string;
  apiKey: string;
  apiSecret: string;
}

/** Calls are on when a LiveKit server is configured. */
export function liveKitConfig(): LiveKitConfig | null {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  // Default: the app's own address at /livekit (the Docker Compose proxy forwards it to the call server).
  const appUrl = process.env.APP_URL;
  const url = process.env.LIVEKIT_URL || (appUrl ? `${appUrl.replace(/^http/, "ws").replace(/\/$/, "")}/livekit` : "");
  if (!url) return null;
  const apiUrl = process.env.LIVEKIT_API_URL || url.replace(/^ws/, "http");
  return { url, apiUrl, apiKey, apiSecret };
}

export const callsEnabled = () => liveKitConfig() !== null;
export const callRoom = (callId: string) => `call-${callId}`;

type CallRow = Call & { participants: CallParticipant[] };

export function toCallDTO(c: CallRow): CallDTO {
  return {
    id: c.id,
    conversationId: c.conversationId,
    kind: c.kind,
    startedById: c.startedById,
    startedAt: c.startedAt.toISOString(),
    endedAt: c.endedAt?.toISOString() ?? null,
    participantIds: c.endedAt ? [] : c.participants.filter((p) => p.leftAt === null).map((p) => p.userId),
  };
}

const withParticipants = { participants: true } satisfies Prisma.CallInclude;

async function publishCall(callId: string) {
  const c = await prisma.call.findUniqueOrThrow({ where: { id: callId }, include: withParticipants });
  realtime().toConversation(c.conversationId, "call:updated", {
    conversationId: c.conversationId,
    call: c.endedAt ? null : toCallDTO(c),
  });
  return c;
}

/** Writes the call card into the timeline message (who joined, how long it lasted). */
async function refreshCallMessage(c: CallRow) {
  if (!c.messageId) return;
  const joined = new Set(c.participants.map((p) => p.userId)).size;
  const meta = {
    callId: c.id,
    kind: c.kind,
    joined,
    endedAt: c.endedAt?.toISOString() ?? null,
    durationSec: c.endedAt ? Math.max(0, Math.round((c.endedAt.getTime() - c.startedAt.getTime()) / 1000)) : null,
  };
  const msg = await prisma.message.update({ where: { id: c.messageId }, data: { meta }, include: messageInclude });
  realtime().toConversation(c.conversationId, "message:updated", toMessageDTO(msg));
}

async function token(actor: Actor, callId: string, cfg: LiveKitConfig): Promise<string> {
  const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true } });
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity: actor.userId, name: me.name, ttl: TOKEN_TTL });
  at.addGrant({ room: callRoom(callId), roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  // Reactions travel as data messages; the media server stamps each with the sender's identity. Raised hands are
  // set through this server (setHand), so people cannot change their own name or attributes in the room.
  return at.toJwt();
}

const kindInput = z.enum(["AUDIO", "VIDEO"]);

/**
 * Starts a call in a conversation, or joins the one already going. Only members can, and only they get a
 * token for this call's room. Direct and group chats ring the other people; channels show a "join" banner.
 */
export async function startOrJoinCall(actor: Actor, conversationId: string, kindRaw: unknown): Promise<CallJoinDTO> {
  const cfg = liveKitConfig();
  if (!cfg) throw invalid("Calls are not set up on this server.");
  const kind = kindInput.safeParse(kindRaw ?? "AUDIO");
  if (!kind.success) throw invalid("Choose a voice or video call.");
  const me = await loadMembership(actor, conversationId);
  const conv = me.conversation;
  if (conv.kind === "SELF") throw invalid("You cannot call yourself.");
  if (conv.archivedAt) throw invalid("This channel is archived.");

  let call = await prisma.call.findFirst({ where: { conversationId, endedAt: null }, include: withParticipants });
  let started = false;
  if (!call) {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const created = await tx.call.create({ data: { conversationId, kind: kind.data, startedById: actor.userId } });
        const seq = await nextSeq(tx, conversationId);
        const msg = await tx.message.create({
          data: {
            conversationId,
            seq,
            senderId: actor.userId,
            clientMsgId: `call:${created.id}`,
            kind: "CALL",
            body: kind.data === "VIDEO" ? "📹 Video call" : "📞 Voice call",
            meta: { callId: created.id, kind: kind.data, joined: 0, endedAt: null, durationSec: null },
          },
          include: messageInclude,
        });
        await tx.conversationMember.update({
          where: { conversationId_userId: { conversationId, userId: actor.userId } },
          data: { lastReadSeq: seq, lastDeliveredSeq: seq },
        });
        const updated = await tx.call.update({
          where: { id: created.id },
          data: { messageId: msg.id },
          include: withParticipants,
        });
        return { call: updated, message: toMessageDTO(msg) };
      });
      // Shared only once committed.
      realtime().toConversation(conversationId, "message:new", result.message);
      call = result.call;
      started = true;
    } catch (e) {
      // Someone else started one at the same moment (partial unique index): join theirs.
      if ((e as { code?: string }).code !== "P2002") throw e;
      call = await prisma.call.findFirst({ where: { conversationId, endedAt: null }, include: withParticipants });
      if (!call) throw e;
    }
  }

  await prisma.callParticipant.upsert({
    where: { callId_userId: { callId: call.id, userId: actor.userId } },
    create: { callId: call.id, userId: actor.userId },
    update: { leftAt: null },
  });
  const fresh = await publishCall(call.id);
  await refreshCallMessage(fresh);

  if (started && (conv.kind === "DM" || conv.kind === "GROUP")) {
    const others = (await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } }))
      .map((m) => m.userId)
      .filter((id) => id !== actor.userId);
    const from = (await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }))?.name ?? "Someone";
    const title = conv.kind === "DM" ? from : `${from} (group call)`;
    realtime().toUsers(others, "call:ring", { call: toCallDTO(fresh), fromName: from, title });
  }
  return { call: toCallDTO(fresh), url: cfg.url, token: await token(actor, call.id, cfg), host: isHost(actor, fresh) };
}

/** Who manages a call: whoever started it, and workspace Owners and Admins. */
const isHost = (actor: Actor, call: Pick<Call, "startedById">) =>
  call.startedById === actor.userId || actor.role === "OWNER" || actor.role === "ADMIN";

async function loadActiveCall(actor: Actor, callId: string) {
  if (!z.string().uuid().safeParse(callId).success) throw notFound("Call not found.");
  const call = await prisma.call.findUnique({ where: { id: callId }, include: withParticipants });
  if (!call) throw notFound("Call not found.");
  await loadMembership(actor, call.conversationId); // NOT_FOUND for non-members
  return call;
}

export async function getActiveCall(actor: Actor, conversationId: string): Promise<CallDTO | null> {
  await loadMembership(actor, conversationId);
  const call = await prisma.call.findFirst({ where: { conversationId, endedAt: null }, include: withParticipants });
  return call ? toCallDTO(call) : null;
}

/** Ends a call: updates its timeline card and tells everyone; direct calls nobody answered become missed calls. */
export async function endCall(callId: string, now = new Date()) {
  const { count } = await prisma.call.updateMany({ where: { id: callId, endedAt: null }, data: { endedAt: now } });
  if (!count) return;
  await prisma.callParticipant.updateMany({ where: { callId, leftAt: null }, data: { leftAt: now } });
  const c = await publishCall(callId);
  await refreshCallMessage(c);
  await removeRoom(callId);

  const conv = await prisma.conversation.findUnique({
    where: { id: c.conversationId },
    select: { kind: true, workspace: { select: { slug: true } }, members: { select: { userId: true } } },
  });
  if (!conv || (conv.kind !== "DM" && conv.kind !== "GROUP")) return;
  const joined = new Set(c.participants.map((p) => p.userId));
  const from = (await prisma.user.findUnique({ where: { id: c.startedById }, select: { name: true } }))?.name ?? "Someone";
  for (const m of conv.members) {
    if (joined.has(m.userId)) continue;
    await notifyUser(m.userId, {
      messageId: c.messageId,
      conversationId: c.conversationId,
      threadId: null,
      kind: "call",
      title: `Missed ${c.kind === "VIDEO" ? "video" : "voice"} call from ${from}`,
      body: "",
      url: `/w/${conv.workspace.slug}/c/${c.conversationId}`,
    });
  }
}

/** I hung up. The call ends when the last person leaves. */
export async function leaveCall(actor: Actor, callId: string) {
  const call = await loadActiveCall(actor, callId);
  if (call.endedAt) return;
  await prisma.callParticipant.updateMany({
    where: { callId, userId: actor.userId, leftAt: null },
    data: { leftAt: new Date() },
  });
  const still = await prisma.callParticipant.count({ where: { callId, leftAt: null } });
  if (still === 0) return endCall(callId);
  const c = await publishCall(callId);
  await refreshCallMessage(c);
}

/** I declined a ringing call. In a one-to-one chat that ends it. */
export async function declineCall(actor: Actor, callId: string) {
  const call = await loadActiveCall(actor, callId);
  if (call.endedAt) return;
  realtime().toUsers([call.startedById], "call:declined", { callId, userId: actor.userId });
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: call.conversationId }, select: { kind: true } });
  const othersJoined = call.participants.some((p) => p.userId !== call.startedById);
  if (conv.kind === "DM" && !othersJoined) await endCall(callId);
}

// ───────────────────────── meeting tools: hands, host controls, inviting ─────────────────────────

/** The room attribute that carries a raised hand: when it went up (ISO time), or "" when down. */
export const HAND_ATTRIBUTE = "hand";

/** What these tools need from the media server (replaced in tests). */
export interface CallMedia {
  participants(room: string): Promise<{ identity: string; attributes: Record<string, string>; micSids: string[] }[]>;
  setAttributes(room: string, identity: string, attributes: Record<string, string>): Promise<void>;
  muteTrack(room: string, identity: string, trackSid: string): Promise<void>;
}

let mediaOverride: CallMedia | null = null;
/** Tests only: use a fake media server. */
export function setCallMedia(m: CallMedia | null) {
  mediaOverride = m;
}

function callMedia(): CallMedia {
  if (mediaOverride) return mediaOverride;
  const svc = roomService();
  if (!svc) throw invalid("Calls are not set up on this server.");
  return {
    async participants(room) {
      return (await svc.listParticipants(room)).map((p) => ({
        identity: p.identity,
        attributes: p.attributes ?? {},
        micSids: p.tracks.filter((t) => t.source === TrackSource.MICROPHONE && !t.muted).map((t) => t.sid),
      }));
    },
    async setAttributes(room, identity, attributes) {
      await svc.updateParticipant(room, identity, { attributes });
    },
    async muteTrack(room, identity, trackSid) {
      await svc.mutePublishedTrack(room, identity, trackSid, true);
    },
  };
}

/** The call, if it is still going on and I am in it. */
async function callImIn(actor: Actor, callId: string) {
  const call = await loadActiveCall(actor, callId);
  if (call.endedAt) throw invalid("This call has ended.");
  if (!call.participants.some((p) => p.userId === actor.userId && p.leftAt === null)) throw invalid("Join the call first.");
  return call;
}

const handInput = z.object({ raised: z.boolean(), userId: z.string().max(64).optional() });

/**
 * Raises or lowers my hand; the call's host can also lower someone else's. Everyone in the room sees the change
 * at once (LiveKit participant attributes), in the order hands went up.
 */
export async function setHand(actor: Actor, callId: string, input: unknown) {
  const parsed = handInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid request.");
  const call = await callImIn(actor, callId);
  const target = parsed.data.userId ?? actor.userId;
  if (target !== actor.userId) {
    if (!isHost(actor, call)) throw forbidden("Only the host can lower other people's hands.");
    if (parsed.data.raised) throw invalid("Only the person themselves can raise their hand.");
  }
  if (!call.participants.some((p) => p.userId === target && p.leftAt === null)) throw notFound("They are not in the call.");
  await callMedia().setAttributes(callRoom(call.id), target, {
    [HAND_ATTRIBUTE]: parsed.data.raised ? new Date().toISOString() : "",
  });
  return { ok: true };
}

/** Host: lowers every raised hand. */
export async function lowerAllHands(actor: Actor, callId: string) {
  const call = await callImIn(actor, callId);
  if (!isHost(actor, call)) throw forbidden("Only the host can lower everyone's hands.");
  const media = callMedia();
  const room = callRoom(call.id);
  const raised = (await media.participants(room)).filter((p) => p.attributes[HAND_ATTRIBUTE]);
  for (const p of raised) await media.setAttributes(room, p.identity, { [HAND_ATTRIBUTE]: "" });
  return { lowered: raised.length };
}

/** Host: mutes someone's microphone (they can unmute themselves), or everyone's but the host's ("all"). */
export async function muteInCall(actor: Actor, callId: string, input: unknown) {
  const parsed = z.object({ userId: z.string().max(64) }).safeParse(input);
  if (!parsed.success) throw invalid("Invalid request.");
  const call = await callImIn(actor, callId);
  if (!isHost(actor, call)) throw forbidden("Only the host can mute other people.");
  const media = callMedia();
  const room = callRoom(call.id);
  const everyone = parsed.data.userId === "all";
  const targets = (await media.participants(room)).filter((p) =>
    everyone ? p.identity !== actor.userId : p.identity === parsed.data.userId,
  );
  if (!everyone && !targets.length) throw notFound("They are not in the call.");
  let muted = 0;
  for (const p of targets)
    for (const sid of p.micSids) {
      await media.muteTrack(room, p.identity, sid);
      muted++;
    }
  if (targets.length)
    realtime().toUsers(
      targets.map((p) => p.identity),
      "call:muted",
      { callId: call.id, byUserId: actor.userId },
    );
  return { muted };
}

/** Rings members of the call's conversation who are not in it yet (anyone in the call can invite). */
export async function inviteToCall(actor: Actor, callId: string, input: unknown) {
  const parsed = z.object({ userIds: z.array(z.string().max(64)).min(1).max(50) }).safeParse(input);
  if (!parsed.success) throw invalid("Choose who to invite.");
  const call = await callImIn(actor, callId);
  const inCall = new Set(call.participants.filter((p) => p.leftAt === null).map((p) => p.userId));
  const members = await prisma.conversationMember.findMany({
    where: { conversationId: call.conversationId, userId: { in: parsed.data.userIds } },
    select: { userId: true },
  });
  const targets = members.map((m) => m.userId).filter((id) => !inCall.has(id) && id !== actor.userId);
  if (!targets.length) throw invalid("Everyone you chose is already in the call or not in this conversation.");
  const from = (await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }))?.name ?? "Someone";
  realtime().toUsers(targets, "call:ring", { call: toCallDTO(call), fromName: from, title: `${from} invited you to a call` });
  return { invited: targets.length };
}

// ───────────────────────── LiveKit room API ─────────────────────────

function roomService(): RoomServiceClient | null {
  const cfg = liveKitConfig();
  return cfg ? new RoomServiceClient(cfg.apiUrl, cfg.apiKey, cfg.apiSecret) : null;
}

async function removeRoom(callId: string) {
  try {
    await roomService()?.deleteRoom(callRoom(callId));
  } catch {
    // Already gone, or the media server is unreachable: LiveKit closes empty rooms by itself.
  }
}

/** Removes someone from a conversation's call at once (they were removed from the conversation or deactivated). */
export async function removeFromActiveCall(conversationId: string, userId: string) {
  const call = await prisma.call.findFirst({ where: { conversationId, endedAt: null } });
  if (!call) return;
  try {
    await roomService()?.removeParticipant(callRoom(call.id), userId);
  } catch {
    // not in the room
  }
  await prisma.callParticipant.updateMany({ where: { callId: call.id, userId, leftAt: null }, data: { leftAt: new Date() } });
  const still = await prisma.callParticipant.count({ where: { callId: call.id, leftAt: null } });
  if (still === 0) await endCall(call.id);
  else await refreshCallMessage(await publishCall(call.id));
}

/** Fire and forget from membership changes: a failure here must not fail the change itself. */
export function dropFromCall(conversationId: string, userId: string) {
  removeFromActiveCall(conversationId, userId).catch((e: unknown) =>
    console.error("[calls] could not remove from call:", e instanceof Error ? e.message : e),
  );
}

export interface RoomLister {
  /** Identities in a room; null when the room does not exist. */
  participants(room: string): Promise<string[] | null>;
}

export function liveKitRoomLister(): RoomLister | null {
  const svc = roomService();
  if (!svc) return null;
  return {
    async participants(room) {
      try {
        return (await svc.listParticipants(room)).map((p) => p.identity);
      } catch (e) {
        if (e instanceof Error && /not.?found|does not exist/i.test(e.message)) return null;
        throw e;
      }
    },
  };
}

/**
 * Brings calls in line with the media server (run by the worker): people who closed the tab without hanging up
 * are marked as left, empty calls end, and direct calls nobody answered end after the ring timeout.
 */
export async function reconcileCalls(lister: RoomLister, now = new Date()): Promise<number> {
  const active = await prisma.call.findMany({
    where: { endedAt: null, startedAt: { lt: new Date(now.getTime() - 20_000) } },
    include: withParticipants,
    take: 200,
  });
  let ended = 0;
  for (const c of active) {
    let present: string[] | null;
    try {
      present = await lister.participants(callRoom(c.id));
    } catch (e) {
      if (!(e instanceof DomainError)) console.error("[calls] room check failed:", e instanceof Error ? e.message : e);
      continue;
    }
    const inRoom = new Set(present ?? []);
    const gone = c.participants.filter((p) => p.leftAt === null && !inRoom.has(p.userId)).map((p) => p.userId);
    if (gone.length) {
      await prisma.callParticipant.updateMany({ where: { callId: c.id, userId: { in: gone } }, data: { leftAt: now } });
    }
    // Marked as left by an earlier check that ran while they were still connecting, but in the room now.
    const marked = c.participants.filter((p) => p.leftAt !== null && inRoom.has(p.userId)).map((p) => p.userId);
    let back: string[] = [];
    if (marked.length) {
      const members = await prisma.conversationMember.findMany({
        where: { conversationId: c.conversationId, userId: { in: marked } },
        select: { userId: true },
      });
      back = members.map((m) => m.userId);
      if (back.length) {
        await prisma.callParticipant.updateMany({ where: { callId: c.id, userId: { in: back } }, data: { leftAt: null } });
      }
    }
    const unanswered =
      now.getTime() - c.startedAt.getTime() > RING_TIMEOUT_MS && new Set(c.participants.map((p) => p.userId)).size <= 1;
    if (inRoom.size === 0 || unanswered) {
      await endCall(c.id, now);
      ended++;
    } else if (gone.length || back.length) {
      await refreshCallMessage(await publishCall(c.id));
    }
  }
  return ended;
}
