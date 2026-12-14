import { createHash } from "node:crypto";
import { Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { personInScope } from "./scope";
import { findSensitive } from "./sensitive";
import {
  ContentError,
  docToPlainText,
  extractMentions,
  isEmoji,
  isPlainDoc,
  type MentionSet,
  plainTextToDoc,
  type RichDoc,
  sanitizeDoc,
} from "./content";
import { type Actor, can } from "./context";
import { loadMembership, nextSeq, stampActivity } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { queueMessageNotifications } from "./notify-queue";
import { messageInclude, toMessageDTO } from "./message-dto";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_LENGTH,
  type MessageDTO,
  type ReceiptDTO,
  type SendMessagePayload,
} from "./realtime-types";

type Tx = Prisma.TransactionClient;
type Membership = Awaited<ReturnType<typeof loadMembership>>;

const uuid = z.string().uuid();

export const sendMessageInput = z.object({
  conversationId: uuid,
  clientMsgId: z.string().min(8).max(64),
  body: z
    .string()
    .max(MAX_MESSAGE_LENGTH * 2)
    .optional(),
  content: z.unknown().optional(),
  parentId: uuid.optional(),
  quotedId: uuid.optional(),
  attachmentIds: z
    .array(uuid)
    .max(MAX_ATTACHMENTS_PER_MESSAGE, `At most ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`)
    .optional(),
});

/** Throws unless the actor may post in this conversation (archived channels and announcement rules). */
export function assertCanPost(actor: Actor, me: Membership) {
  const conv = me.conversation;
  if (conv.archivedAt) throw invalid("This channel is archived and read-only.");
  if (conv.isAnnouncement && me.role !== "ADMIN" && !can(actor, "announcement.post")) {
    throw forbidden("Only admins can post in this announcement channel.");
  }
}

/** Validates content and derives the stored fields. Documents with no formatting are stored as text only. */
function prepareContent(input: { body?: string; content?: unknown }): { body: string; content: RichDoc | null; doc: RichDoc } {
  let doc: RichDoc;
  try {
    doc = input.content !== undefined ? sanitizeDoc(input.content) : plainTextToDoc((input.body ?? "").trim());
  } catch (e) {
    if (e instanceof ContentError) throw invalid(e.message);
    throw e;
  }
  const body = docToPlainText(doc);
  if (body.length > MAX_MESSAGE_LENGTH) throw invalid(`Messages can be at most ${MAX_MESSAGE_LENGTH} characters.`);
  return { body, content: isPlainDoc(doc) ? null : doc, doc };
}

/**
 * Resolves mentions on the server. Only members of the conversation are recorded (others are not
 * notified and learn nothing). @channel and @all need their permission and only apply in channels.
 */
async function resolveMentions(actor: Actor, me: Membership, mentions: MentionSet) {
  const isChannel = me.conversation.kind === "CHANNEL";
  if (isChannel && mentions.all && !can(actor, "mention.all")) throw forbidden("Your role cannot use @all.");
  if (isChannel && mentions.channel && !can(actor, "mention.channel")) throw forbidden("Your role cannot use @channel.");
  const ids = mentions.userIds.filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(0, 100);
  const members = ids.length
    ? await prisma.conversationMember.findMany({
        where: { conversationId: me.conversationId, userId: { in: ids } },
        select: { userId: true },
      })
    : [];
  return { userIds: members.map((m) => m.userId), channel: isChannel && mentions.channel, all: isChannel && mentions.all };
}

async function writeMentions(tx: Tx, messageId: string, m: { userIds: string[]; channel: boolean; all: boolean }) {
  await tx.mention.deleteMany({ where: { messageId } });
  const data: Prisma.MentionCreateManyInput[] = [
    ...m.userIds.map((userId) => ({ messageId, kind: "USER" as const, userId })),
    ...(m.channel ? [{ messageId, kind: "CHANNEL" as const }] : []),
    ...(m.all ? [{ messageId, kind: "ALL" as const }] : []),
  ];
  if (data.length) await tx.mention.createMany({ data });
}

const findByClientId = (conversationId: string, senderId: string, clientMsgId: string) =>
  prisma.message.findUnique({
    where: { conversationId_senderId_clientMsgId: { conversationId, senderId, clientMsgId } },
    include: messageInclude,
  });

/**
 * Sends a message. Idempotent: retrying with the same clientMsgId returns the original message,
 * so reconnects and offline-queue replays never create duplicates.
 */
export async function sendMessage(actor: Actor, input: SendMessagePayload): Promise<MessageDTO> {
  const parsed = sendMessageInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid message.");
  const { conversationId, clientMsgId, parentId, quotedId } = parsed.data;
  const attachmentIds = [...new Set(parsed.data.attachmentIds ?? [])];

  const me = await loadMembership(actor, conversationId);
  const existing = await findByClientId(conversationId, actor.userId, clientMsgId);
  if (existing) return toMessageDTO(existing);

  assertCanPost(actor, me);
  const { body, content, doc } = prepareContent(parsed.data);
  if (!body && attachmentIds.length === 0) throw invalid("Message is empty.");

  if (parentId) {
    const parent = await prisma.message.findUnique({ where: { id: parentId } });
    if (!parent || parent.conversationId !== conversationId) throw notFound("Message not found.");
    if (parent.parentId) throw invalid("Reply to the first message of the thread.");
    if (parent.deletedAt || parent.kind === "SYSTEM") throw invalid("You cannot reply to this message.");
  }
  if (quotedId) {
    const quoted = await prisma.message.findUnique({ where: { id: quotedId } });
    if (!quoted || quoted.conversationId !== conversationId) throw notFound("Message not found.");
    if (quoted.deletedAt || quoted.kind === "SYSTEM") throw invalid("You cannot quote this message.");
  }
  const mentions = await resolveMentions(actor, me, extractMentions(doc));

  let result: { message: MessageDTO; parent: MessageDTO | null };
  try {
    result = await prisma.$transaction(async (tx) => {
      const seq = await nextSeq(tx, conversationId);
      const created = await tx.message.create({
        data: {
          conversationId,
          seq,
          senderId: actor.userId,
          clientMsgId,
          body,
          content: content ?? undefined,
          parentId: parentId ?? null,
          quotedId: quotedId ?? null,
        },
      });
      if (attachmentIds.length) {
        // Claim the uploads atomically: only my own unsent uploads to this conversation qualify.
        const { count } = await tx.attachment.updateMany({
          where: { id: { in: attachmentIds }, uploaderId: actor.userId, conversationId, messageId: null },
          data: { messageId: created.id },
        });
        if (count !== attachmentIds.length) throw invalid("Some files are missing or were already sent. Upload them again.");
      }
      await writeMentions(tx, created.id, mentions);

      let parent: MessageDTO | null = null;
      if (parentId) {
        const updatedParent = await tx.message.update({
          where: { id: parentId },
          data: { replyCount: { increment: 1 }, lastReplyAt: created.createdAt },
          include: messageInclude,
        });
        parent = toMessageDTO(updatedParent);
        // Follow the thread: me, its author, and everyone mentioned in this reply.
        const followers = new Set([actor.userId, ...mentions.userIds]);
        if (updatedParent.senderId) followers.add(updatedParent.senderId);
        await tx.threadSubscription.createMany({
          data: [...followers].map((userId) => ({ messageId: parentId, userId })),
          skipDuplicates: true,
        });
        await tx.threadSubscription.update({
          where: { messageId_userId: { messageId: parentId, userId: actor.userId } },
          data: { lastReadSeq: seq },
        });
      } else {
        // Posting in the main timeline means I have seen it up to here.
        await tx.conversationMember.update({
          where: { conversationId_userId: { conversationId, userId: actor.userId } },
          data: { lastReadSeq: seq, lastDeliveredSeq: seq },
        });
      }
      const full = await tx.message.findUniqueOrThrow({ where: { id: created.id }, include: messageInclude });
      return { message: toMessageDTO(full), parent };
    });
  } catch (e) {
    // A concurrent retry with the same clientMsgId won the race: return its message.
    if ((e as { code?: string }).code !== "P2002") throw e;
    return toMessageDTO((await findByClientId(conversationId, actor.userId, clientMsgId))!);
  }

  const { message, parent } = result;
  realtime().toConversation(conversationId, "message:new", message);
  queueMessageNotifications(message.id);
  // The composer warned about sensitive numbers and the sender went ahead: record that (not the content).
  const sensitive = findSensitive(body);
  if (sensitive.length) {
    await prisma
      .$transaction((tx) =>
        appendAudit(tx, {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: "message.sensitive_posted",
          targetType: "message",
          targetId: message.id,
          ip: actor.ip,
          meta: { conversationId, kinds: sensitive },
        }),
      )
      .catch((e: unknown) => console.error("[messages] audit failed:", e));
  }
  if (parent) realtime().toConversation(conversationId, "message:updated", parent);
  else {
    realtime().toConversation(conversationId, "receipt:updated", {
      conversationId,
      userId: actor.userId,
      lastReadSeq: message.seq,
      lastDeliveredSeq: message.seq,
    });
  }
  return message;
}

async function loadMessage(actor: Actor, messageId: string) {
  if (!uuid.safeParse(messageId).success) throw notFound("Message not found.");
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg) throw notFound("Message not found.");
  const me = await loadMembership(actor, msg.conversationId); // throws NOT_FOUND for non-members
  return { msg, me };
}

const loadDTO = async (id: string, viewerId?: string) =>
  toMessageDTO(await prisma.message.findUniqueOrThrow({ where: { id }, include: messageInclude }), viewerId);

/** Re-reads a message and pushes it to everyone in the conversation. */
export async function publishMessageUpdate(messageId: string): Promise<MessageDTO> {
  const dto = await loadDTO(messageId);
  realtime().toConversation(dto.conversationId, "message:updated", dto);
  return dto;
}

/** Edits my own message. Mentions are re-derived; the "edited" label comes from editedAt. */
export async function editMessage(
  actor: Actor,
  messageId: string,
  input: { body?: string; content?: unknown },
): Promise<MessageDTO> {
  const { msg, me } = await loadMessage(actor, messageId);
  if (msg.senderId !== actor.userId || msg.kind !== "TEXT") throw forbidden("You can only edit your own messages.");
  if (msg.deletedAt) throw invalid("This message was deleted.");
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  const { body, content, doc } = prepareContent(input);
  if (!body && (await prisma.attachment.count({ where: { messageId } })) === 0) {
    throw invalid("Message is empty. Delete it instead.");
  }
  if (body === msg.body && JSON.stringify(content) === JSON.stringify(msg.content)) return loadDTO(messageId);
  const mentions = await resolveMentions(actor, me, extractMentions(doc));
  await prisma.$transaction(async (tx) => {
    await tx.message.update({
      where: { id: msg.id },
      data: { body, content: content ?? Prisma.DbNull, editedAt: new Date() },
    });
    await writeMentions(tx, msg.id, mentions);
  });
  return publishMessageUpdate(msg.id);
}

export async function deleteMessage(actor: Actor, messageId: string): Promise<MessageDTO> {
  const { msg } = await loadMessage(actor, messageId);
  const own = msg.senderId === actor.userId;
  // Moderators reach people within their scope (an HOD: people in their departments).
  const moderator = !own && msg.senderId !== null && (await personInScope(actor, "message.delete.any", msg.senderId));
  if (msg.kind === "SYSTEM" || (!own && !moderator)) throw forbidden("You can only delete your own messages.");
  if (msg.deletedAt) return loadDTO(messageId);
  await prisma.$transaction(async (tx) => {
    await tx.message.update({ where: { id: msg.id }, data: { deletedAt: new Date() } });
    await tx.pin.deleteMany({ where: { messageId: msg.id } });
    await tx.reaction.deleteMany({ where: { messageId: msg.id } });
    await tx.mention.deleteMany({ where: { messageId: msg.id } });
    if (msg.parentId) await tx.message.update({ where: { id: msg.parentId }, data: { replyCount: { decrement: 1 } } });
    if (!own) {
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "message.deleted_by_moderator",
        targetType: "message",
        targetId: msg.id,
        ip: actor.ip,
        meta: { conversationId: msg.conversationId, senderId: msg.senderId },
      });
    }
  });
  if (msg.parentId) await publishMessageUpdate(msg.parentId);
  return publishMessageUpdate(msg.id);
}

// ───────────────────────── reactions, pins, favorites ─────────────────────────

const MAX_DISTINCT_REACTIONS = 50;

/** Adds or removes my reaction. */
export async function setReaction(actor: Actor, messageId: string, emoji: string, on: boolean): Promise<MessageDTO> {
  if (typeof emoji !== "string" || !isEmoji(emoji)) throw invalid("Pick an emoji.");
  const { msg, me } = await loadMessage(actor, messageId);
  if (msg.deletedAt || msg.kind === "SYSTEM") throw invalid("You cannot react to this message.");
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  if (on) {
    const distinct = await prisma.reaction.findMany({ where: { messageId }, distinct: ["emoji"], select: { emoji: true } });
    if (distinct.length >= MAX_DISTINCT_REACTIONS && !distinct.some((d) => d.emoji === emoji)) {
      throw invalid("This message has too many different reactions.");
    }
    await prisma.reaction.createMany({ data: [{ messageId, userId: actor.userId, emoji }], skipDuplicates: true });
  } else {
    await prisma.reaction.deleteMany({ where: { messageId, userId: actor.userId, emoji } });
  }
  return publishMessageUpdate(messageId);
}

/** Pins or unpins a message for everyone in the conversation. In channels, only channel admins can pin. */
export async function setMessagePinned(actor: Actor, messageId: string, pinned: boolean): Promise<MessageDTO> {
  const { msg, me } = await loadMessage(actor, messageId);
  if (msg.deletedAt || msg.kind === "SYSTEM") throw invalid("You cannot pin this message.");
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  if (me.conversation.kind === "CHANNEL" && me.role !== "ADMIN" && !can(actor, "member.manage")) {
    throw forbidden("Only channel admins can pin messages.");
  }
  const was = (await prisma.pin.count({ where: { messageId } })) > 0;
  if (pinned) {
    await prisma.pin.upsert({
      where: { messageId },
      create: { messageId, conversationId: msg.conversationId, pinnedById: actor.userId },
      update: {},
    });
  } else {
    await prisma.pin.deleteMany({ where: { messageId } });
  }
  const updated = await publishMessageUpdate(messageId);
  if (was !== pinned) {
    await stampActivity(
      msg.conversationId,
      actor.userId,
      (n) => (pinned ? `${n} pinned a message.` : `${n} unpinned a message.`),
      {
        type: pinned ? "pinned" : "unpinned",
        messageId,
      },
    );
  }
  return updated;
}

export async function listPinnedMessages(actor: Actor, conversationId: string): Promise<MessageDTO[]> {
  await loadMembership(actor, conversationId);
  const rows = await prisma.message.findMany({
    where: { conversationId, pin: { isNot: null }, deletedAt: null },
    include: messageInclude,
    orderBy: { pin: { createdAt: "desc" } },
    take: 100,
  });
  return rows.map((r) => toMessageDTO(r));
}

/** Personal bookmark, visible only to me. */
export async function setFavorite(actor: Actor, messageId: string, on: boolean) {
  const { msg } = await loadMessage(actor, messageId);
  if (on) {
    if (msg.deletedAt) throw invalid("This message was deleted.");
    await prisma.favorite.createMany({ data: [{ userId: actor.userId, messageId }], skipDuplicates: true });
  } else {
    await prisma.favorite.deleteMany({ where: { userId: actor.userId, messageId } });
  }
  realtime().toUsers([actor.userId], "favorites:changed", {});
}

/** My favorites in this workspace, newest first, limited to conversations I still belong to. */
export async function listFavorites(actor: Actor) {
  const rows = await prisma.favorite.findMany({
    where: {
      userId: actor.userId,
      message: {
        deletedAt: null,
        conversation: { workspaceId: actor.workspaceId, members: { some: { userId: actor.userId } } },
      },
    },
    include: { message: { include: { ...messageInclude, conversation: { select: { id: true, kind: true, name: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((f) => ({
    favoritedAt: f.createdAt.toISOString(),
    conversation: f.message.conversation,
    message: toMessageDTO(f.message),
  }));
}

// ───────────────────────── forwarding ─────────────────────────

export const MAX_FORWARD_TARGETS = 10;

/**
 * Forwards a message to other conversations I belong to. The copy links to the original (its sender and
 * time are shown, never the source conversation). Clean files are attached again. Idempotent per target.
 */
export async function forwardMessage(
  actor: Actor,
  input: { messageId: string; conversationIds: string[]; clientMsgId: string },
): Promise<MessageDTO[]> {
  const targets = [...new Set(Array.isArray(input.conversationIds) ? input.conversationIds.map(String) : [])];
  if (targets.length === 0) throw invalid("Choose where to forward it.");
  if (targets.length > MAX_FORWARD_TARGETS)
    throw invalid(`You can forward to at most ${MAX_FORWARD_TARGETS} conversations at once.`);
  if (typeof input.clientMsgId !== "string" || !/^[A-Za-z0-9:_-]{8,64}$/.test(input.clientMsgId))
    throw invalid("Invalid request.");
  const { msg, me: source } = await loadMessage(actor, input.messageId);
  if (msg.deletedAt || msg.kind !== "TEXT") throw invalid("You cannot forward this message.");
  if (source.conversation.restrictForward) throw forbidden("Forwarding is turned off in this channel.");
  const files = await prisma.attachment.findMany({
    where: { messageId: msg.id, scanStatus: { in: ["CLEAN", "SKIPPED"] } },
    orderBy: { createdAt: "asc" },
  });
  const originalId = msg.forwardedFromId ?? msg.id;

  // Check every target before writing anything.
  const memberships = await Promise.all(targets.map((id) => loadMembership(actor, id)));
  for (const me of memberships) assertCanPost(actor, me);

  const out: MessageDTO[] = [];
  for (const me of memberships) {
    const conversationId = me.conversationId;
    const clientMsgId = `fwd:${createHash("sha256").update(`${input.clientMsgId}:${conversationId}`).digest("hex").slice(0, 40)}`;
    const existing = await findByClientId(conversationId, actor.userId, clientMsgId);
    if (existing) {
      out.push(toMessageDTO(existing));
      continue;
    }
    const dto = await prisma.$transaction(async (tx) => {
      const seq = await nextSeq(tx, conversationId);
      const created = await tx.message.create({
        data: {
          conversationId,
          seq,
          senderId: actor.userId,
          clientMsgId,
          body: msg.body,
          content: msg.content ?? undefined,
          forwardedFromId: originalId,
        },
      });
      if (files.length) {
        await tx.attachment.createMany({
          data: files.map((f) => ({
            conversationId,
            messageId: created.id,
            uploaderId: actor.userId,
            storageKey: f.storageKey,
            name: f.name,
            mime: f.mime,
            size: f.size,
            width: f.width,
            height: f.height,
            thumbKey: f.thumbKey,
            scanStatus: f.scanStatus,
            scannedAt: f.scannedAt,
          })),
        });
      }
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId: actor.userId } },
        data: { lastReadSeq: seq, lastDeliveredSeq: seq },
      });
      return toMessageDTO(await tx.message.findUniqueOrThrow({ where: { id: created.id }, include: messageInclude }));
    });
    realtime().toConversation(conversationId, "message:new", dto);
    queueMessageNotifications(dto.id);
    out.push(dto);
  }
  return out;
}

// ───────────────────────── reading ─────────────────────────

export const PAGE_SIZE = 50;

export interface MessagePage {
  messages: MessageDTO[];
  /** Older messages exist before the first one returned. */
  hasMore: boolean;
  /** Newer messages exist after the last one returned. */
  hasNewer: boolean;
}

/**
 * Main-timeline history (thread replies excluded) in ascending seq order.
 * `beforeSeq` pages back, `afterSeq` pages forward, `aroundId` loads a window centred on one message
 * (for a thread reply, centred on its thread's first message).
 */
export async function listMessages(
  actor: Actor,
  conversationId: string,
  opts: { beforeSeq?: number; afterSeq?: number; aroundId?: string; limit?: number } = {},
): Promise<MessagePage> {
  await loadMembership(actor, conversationId);
  const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), 200);
  const root = { conversationId, parentId: null };

  if (opts.aroundId) {
    if (!uuid.safeParse(opts.aroundId).success) throw notFound("Message not found.");
    const target = await prisma.message.findUnique({ where: { id: opts.aroundId } });
    if (!target || target.conversationId !== conversationId) throw notFound("Message not found.");
    const anchor = target.parentId ? await prisma.message.findUniqueOrThrow({ where: { id: target.parentId } }) : target;
    const half = Math.max(1, Math.floor(limit / 2));
    const [older, newer] = await Promise.all([
      prisma.message.findMany({
        where: { ...root, seq: { lt: anchor.seq } },
        orderBy: { seq: "desc" },
        take: half + 1,
        include: messageInclude,
      }),
      prisma.message.findMany({
        where: { ...root, seq: { gte: anchor.seq } },
        orderBy: { seq: "asc" },
        take: half + 1,
        include: messageInclude,
      }),
    ]);
    return {
      messages: [...older.slice(0, half).reverse(), ...newer.slice(0, half)].map((r) => toMessageDTO(r, actor.userId)),
      hasMore: older.length > half,
      hasNewer: newer.length > half,
    };
  }
  if (opts.afterSeq !== undefined) {
    const rows = await prisma.message.findMany({
      where: { ...root, seq: { gt: opts.afterSeq } },
      orderBy: { seq: "asc" },
      take: limit + 1,
      include: messageInclude,
    });
    return {
      messages: rows.slice(0, limit).map((r) => toMessageDTO(r, actor.userId)),
      hasMore: true,
      hasNewer: rows.length > limit,
    };
  }
  const rows = await prisma.message.findMany({
    where: { ...root, ...(opts.beforeSeq !== undefined ? { seq: { lt: opts.beforeSeq } } : {}) },
    orderBy: { seq: "desc" },
    take: limit + 1,
    include: messageInclude,
  });
  return {
    messages: rows
      .slice(0, limit)
      .reverse()
      .map((r) => toMessageDTO(r, actor.userId)),
    hasMore: rows.length > limit,
    hasNewer: false,
  };
}

/** A thread: its first message and every reply, oldest first. */
export async function listThread(actor: Actor, messageId: string): Promise<{ root: MessageDTO; replies: MessageDTO[] }> {
  const { msg } = await loadMessage(actor, messageId);
  const rootId = msg.parentId ?? msg.id;
  const [root, replies] = await Promise.all([
    loadDTO(rootId, actor.userId),
    prisma.message.findMany({ where: { parentId: rootId }, orderBy: { seq: "asc" }, take: 1000, include: messageInclude }),
  ]);
  return { root, replies: replies.map((r) => toMessageDTO(r, actor.userId)) };
}

/** Marks a thread read up to its latest reply. */
export async function markThreadRead(actor: Actor, messageId: string) {
  const { msg } = await loadMessage(actor, messageId);
  const rootId = msg.parentId ?? msg.id;
  const last = await prisma.message.findFirst({ where: { parentId: rootId }, orderBy: { seq: "desc" }, select: { seq: true } });
  await prisma.threadSubscription.updateMany({
    where: { messageId: rootId, userId: actor.userId, lastReadSeq: { lt: last?.seq ?? 0 } },
    data: { lastReadSeq: last?.seq ?? 0 },
  });
}

/** Messages (main timeline and thread replies) missed while disconnected, for every conversation the client was showing. */
export async function syncMessages(actor: Actor, conversations: { id: string; afterSeq: number }[]): Promise<MessageDTO[]> {
  const out: MessageDTO[] = [];
  for (const c of conversations.slice(0, 100)) {
    try {
      await loadMembership(actor, c.id);
      const rows = await prisma.message.findMany({
        where: { conversationId: c.id, seq: { gt: Math.max(0, Math.floor(c.afterSeq)) } },
        orderBy: { seq: "asc" },
        take: 200,
        include: messageInclude,
      });
      out.push(...rows.map((r) => toMessageDTO(r, actor.userId)));
    } catch {
      // The user may have left or been removed; skip that conversation.
    }
  }
  return out;
}

async function updateReceipt(actor: Actor, conversationId: string, seq: number, field: "read" | "delivered") {
  const me = await loadMembership(actor, conversationId);
  const target = Math.min(Math.max(0, Math.floor(seq)), me.conversation.lastSeq);
  const data =
    field === "read"
      ? { lastReadSeq: target, lastDeliveredSeq: Math.max(target, me.lastDeliveredSeq) }
      : { lastDeliveredSeq: target };
  const current = field === "read" ? me.lastReadSeq : me.lastDeliveredSeq;
  if (target <= current) return null;
  const { count } = await prisma.conversationMember.updateMany({
    where: {
      conversationId,
      userId: actor.userId,
      ...(field === "read" ? { lastReadSeq: { lt: target } } : { lastDeliveredSeq: { lt: target } }),
    },
    data,
  });
  if (count === 0) return null;
  const row = await prisma.conversationMember.findUniqueOrThrow({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    select: { lastReadSeq: true, lastDeliveredSeq: true },
  });
  const receipt: ReceiptDTO = { conversationId, userId: actor.userId, ...row };
  realtime().toConversation(conversationId, "receipt:updated", receipt);
  return receipt;
}

export const markRead = (actor: Actor, conversationId: string, seq: number) => updateReceipt(actor, conversationId, seq, "read");
export const markDelivered = (actor: Actor, conversationId: string, seq: number) =>
  updateReceipt(actor, conversationId, seq, "delivered");

/** Marks everything from `seq` onwards as unread for the actor only. */
export async function markUnread(actor: Actor, conversationId: string, seq: number) {
  const me = await loadMembership(actor, conversationId);
  const target = Math.min(Math.max(0, Math.floor(seq) - 1), me.conversation.lastSeq);
  await prisma.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    data: { lastReadSeq: target },
  });
  realtime().toUsers([actor.userId], "conversation:changed", { conversationId });
}
