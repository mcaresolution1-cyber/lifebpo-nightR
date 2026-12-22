import { prisma } from "@teamhub/db";
import { TokenVerifier } from "livekit-server-sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  callRoom,
  createChannel,
  createRecordingPublisher,
  declineCall,
  getActiveCall,
  leaveCall,
  noopPublisher,
  openDirectConversation,
  reconcileCalls,
  removeChannelMember,
  setRealtimePublisher,
  startOrJoinCall,
  setHand,
  lowerAllHands,
  muteInCall,
  inviteToCall,
  setCallMedia,
  type CallMedia,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

const KEY = "test-key";
const SECRET = "test-secret-that-is-long-enough-0123456789";

let rec: ReturnType<typeof createRecordingPublisher>;
beforeAll(() => {
  // A port nothing listens on: room API calls fail fast and are tolerated.
  process.env.LIVEKIT_URL = "ws://127.0.0.1:9";
  process.env.LIVEKIT_API_KEY = KEY;
  process.env.LIVEKIT_API_SECRET = SECRET;
});
afterAll(() => {
  delete process.env.LIVEKIT_URL;
  delete process.env.LIVEKIT_API_KEY;
  delete process.env.LIVEKIT_API_SECRET;
  setRealtimePublisher(noopPublisher);
});
beforeEach(() => {
  rec = createRecordingPublisher();
  setRealtimePublisher(rec.publisher);
});

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const a = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const b = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const outsider = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  return { ws, owner: ownerActor, a, b, outsider };
}

const fakeRoom = (rooms: Record<string, string[] | null>) => ({ participants: async (room: string) => rooms[room] ?? null });

describe("calls", () => {
  it("issues a token for this call's room only, to members only, and rings the other person", async () => {
    const { a, b, outsider } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const join = await startOrJoinCall(a, dm.id, "VIDEO");
    expect(join.url).toBe("ws://127.0.0.1:9");
    const claims = await new TokenVerifier(KEY, SECRET).verify(join.token);
    expect(claims.sub).toBe(a.userId);
    expect(claims.video).toMatchObject({ room: callRoom(join.call.id), roomJoin: true });

    expect(rec.events.some((e) => e.target === `user:${b.userId}` && e.event === "call:ring")).toBe(true);
    const card = rec.events.find((e) => e.event === "message:new")!.payload as { kind: string; body: string };
    expect(card).toMatchObject({ kind: "CALL", body: "📹 Video call" });

    await expect(startOrJoinCall(outsider, dm.id, "AUDIO")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(leaveCall(outsider, join.call.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // The other person joins the same call (no second call is started).
    const bJoin = await startOrJoinCall(b, dm.id, "AUDIO");
    expect(bJoin.call.id).toBe(join.call.id);
    expect(bJoin.call.participantIds.sort()).toEqual([a.userId, b.userId].sort());

    await leaveCall(a, join.call.id);
    expect((await getActiveCall(b, dm.id))!.participantIds).toEqual([b.userId]);
    await leaveCall(b, join.call.id);
    expect(await getActiveCall(b, dm.id)).toBeNull();
    const msg = await prisma.message.findFirstOrThrow({ where: { conversationId: dm.id, kind: "CALL" } });
    expect(msg.meta).toMatchObject({ joined: 2, durationSec: expect.any(Number) });
  });

  it("declining a direct call ends it and the caller hears about it; missed calls notify", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const { call } = await startOrJoinCall(a, dm.id, "AUDIO");
    rec.events.length = 0;
    await declineCall(b, call.id);
    expect(rec.events.some((e) => e.target === `user:${a.userId}` && e.event === "call:declined")).toBe(true);
    expect(await getActiveCall(a, dm.id)).toBeNull();
    const missed = rec.events.find((e) => e.target === `user:${b.userId}` && e.event === "notification");
    expect(missed?.payload).toMatchObject({ kind: "call", title: expect.stringContaining("Missed voice call") });
  });

  it("only one call per conversation, even when two people start at once", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: `floor-${crypto.randomUUID().slice(0, 6)}`, memberIds: [a.userId, b.userId] });
    const [x, y] = await Promise.all([startOrJoinCall(a, ch.id, "AUDIO"), startOrJoinCall(b, ch.id, "AUDIO")]);
    expect(x.call.id).toBe(y.call.id);
    // Channels do not ring.
    expect(rec.events.some((e) => e.event === "call:ring")).toBe(false);
  });

  it("removing someone from the conversation takes them out of its call", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: `ops-${crypto.randomUUID().slice(0, 6)}`, memberIds: [a.userId, b.userId] });
    const { call } = await startOrJoinCall(a, ch.id, "AUDIO");
    await startOrJoinCall(b, ch.id, "AUDIO");
    await removeChannelMember(owner, ch.id, b.userId);
    await expect.poll(async () => (await getActiveCall(a, ch.id))?.participantIds).toEqual([a.userId]);
    expect(call.id).toBeTruthy();
  });

  it("reconciles with the media server: closed tabs leave, empty and unanswered calls end", async () => {
    const { a, b, owner } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const { call } = await startOrJoinCall(a, dm.id, "AUDIO");
    await startOrJoinCall(b, dm.id, "AUDIO");
    const later = new Date(Date.now() + 30_000);
    // B closed the tab: only A is still in the room.
    await reconcileCalls(fakeRoom({ [callRoom(call.id)]: [a.userId] }), later);
    expect((await getActiveCall(a, dm.id))!.participantIds).toEqual([a.userId]);
    // B was only slow to connect: once in the room they count as present again.
    await reconcileCalls(fakeRoom({ [callRoom(call.id)]: [a.userId, b.userId] }), later);
    expect((await getActiveCall(a, dm.id))!.participantIds.sort()).toEqual([a.userId, b.userId].sort());
    // Everyone gone: the call ends.
    await reconcileCalls(fakeRoom({}), later);
    expect(await getActiveCall(a, dm.id)).toBeNull();

    // Nobody answers a direct call for a minute: it ends as missed.
    const dm2 = await openDirectConversation(owner, [b.userId]);
    const ring = await startOrJoinCall(owner, dm2.id, "AUDIO");
    await reconcileCalls(fakeRoom({ [callRoom(ring.call.id)]: [owner.userId] }), new Date(Date.now() + 65_000));
    expect(await getActiveCall(owner, dm2.id)).toBeNull();
  });

  describe("meeting tools", () => {
    /** A fake media server: who is in each room, their attributes and live microphone tracks. */
    function fakeMedia() {
      const rooms = new Map<string, Map<string, { attributes: Record<string, string>; micSids: string[] }>>();
      const muted: string[] = [];
      const media: CallMedia = {
        async participants(room) {
          return [...(rooms.get(room) ?? new Map()).entries()].map(([identity, p]) => ({ identity, ...p }));
        },
        async setAttributes(room, identity, attributes) {
          const p = rooms.get(room)?.get(identity);
          if (p) Object.assign(p.attributes, attributes);
        },
        async muteTrack(room, identity, sid) {
          muted.push(`${identity}:${sid}`);
          const p = rooms.get(room)?.get(identity);
          if (p) p.micSids = p.micSids.filter((x) => x !== sid);
        },
      };
      const enter = (callId: string, userId: string) => {
        const r = rooms.get(callRoom(callId)) ?? new Map();
        r.set(userId, { attributes: {}, micSids: [`mic-${userId.slice(0, 4)}`] });
        rooms.set(callRoom(callId), r);
      };
      const attr = (callId: string, userId: string) => rooms.get(callRoom(callId))?.get(userId)?.attributes.hand ?? "";
      return { media, enter, attr, muted };
    }
    afterAll(() => setCallMedia(null));

    async function meeting() {
      const env = await setup();
      const c = (await addMember(env.ws.id, env.ws.slug, "AGENT")).actor;
      const group = await openDirectConversation(env.owner, [env.a.userId, env.b.userId, c.userId]);
      const fm = fakeMedia();
      setCallMedia(fm.media);
      const start = await startOrJoinCall(env.a, group.id, "VIDEO");
      const bJoin = await startOrJoinCall(env.b, group.id, "VIDEO");
      fm.enter(start.call.id, env.a.userId);
      fm.enter(start.call.id, env.b.userId);
      return { ...env, c, group, fm, callId: start.call.id, start, bJoin };
    }

    it("people in the call raise and lower their own hands; only the host lowers others'", async () => {
      const m = await meeting();
      expect(m.start.host).toBe(true); // started it
      expect(m.bJoin.host).toBe(false);
      await setHand(m.b, m.callId, { raised: true });
      expect(m.fm.attr(m.callId, m.b.userId)).toMatch(/^\d{4}-\d\d-\d\dT/);
      // B cannot lower someone else's hand or raise it for them.
      await setHand(m.a, m.callId, { raised: true });
      await expect(setHand(m.b, m.callId, { raised: false, userId: m.a.userId })).rejects.toThrow(/Only the host/);
      await expect(setHand(m.a, m.callId, { raised: true, userId: m.b.userId })).rejects.toThrow(/themselves/);
      // The host lowers B's hand; then everyone's.
      await setHand(m.a, m.callId, { raised: false, userId: m.b.userId });
      expect(m.fm.attr(m.callId, m.b.userId)).toBe("");
      await setHand(m.b, m.callId, { raised: true });
      expect(await lowerAllHands(m.a, m.callId)).toEqual({ lowered: 2 });
      expect(m.fm.attr(m.callId, m.a.userId)).toBe("");
      await expect(lowerAllHands(m.b, m.callId)).rejects.toThrow(/Only the host/);
      // Not in the call (C is a member but has not joined), or not a member at all: refused.
      await expect(setHand(m.c, m.callId, { raised: true })).rejects.toThrow(/Join the call first/);
      await expect(setHand(m.outsider, m.callId, { raised: true })).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("workspace admins are hosts too; the host mutes one person or everyone else and they are told", async () => {
      const m = await meeting();
      await expect(muteInCall(m.b, m.callId, { userId: m.a.userId })).rejects.toThrow(/Only the host/);
      rec.events.length = 0;
      expect(await muteInCall(m.a, m.callId, { userId: m.b.userId })).toEqual({ muted: 1 });
      expect(rec.events.some((e) => e.target === `user:${m.b.userId}` && e.event === "call:muted")).toBe(true);
      m.fm.enter(m.callId, m.b.userId); // B unmuted
      expect(await muteInCall(m.a, m.callId, { userId: "all" })).toEqual({ muted: 1 }); // not the host's own mic
      expect(m.fm.muted.every((x) => !x.startsWith(m.a.userId))).toBe(true);

      // The workspace owner joins someone else's call and is a host there too.
      const ownerJoin = await startOrJoinCall(m.owner, m.group.id, "AUDIO");
      expect(ownerJoin.host).toBe(true);
      m.fm.enter(m.callId, m.owner.userId);
      await setHand(m.b, m.callId, { raised: true });
      await setHand(m.owner, m.callId, { raised: false, userId: m.b.userId });
      expect(m.fm.attr(m.callId, m.b.userId)).toBe("");
    });

    it("anyone in the call can ring members who are not in it; outsiders cannot be invited", async () => {
      const m = await meeting();
      rec.events.length = 0;
      expect(await inviteToCall(m.b, m.callId, { userIds: [m.c.userId, m.a.userId, m.outsider.userId] })).toEqual({
        invited: 1,
      });
      const rings = rec.events.filter((e) => e.event === "call:ring");
      expect(rings.map((e) => e.target)).toEqual([`user:${m.c.userId}`]);
      await expect(inviteToCall(m.b, m.callId, { userIds: [m.outsider.userId] })).rejects.toThrow(/already in the call or not/);
      await expect(inviteToCall(m.c, m.callId, { userIds: [m.a.userId] })).rejects.toThrow(/Join the call first/);
    });
  });
});
