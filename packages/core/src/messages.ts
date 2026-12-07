import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, can, scopeOf } from "./context";
import { loadMembership, nextSeq, toMessageDTO } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { MAX_MESSAGE_LENGTH, type MessageDTO, type ReceiptDTO } from "./realtime-types";

export const sendMessageInput = z.object({
  conversationId: z.string().uuid(),
  clientMsgId: z.string().min(8).max(64),
  body: z
    .string()
    .transform((s) => s.replace(/\r\n/g, "\n").trim())
    .pipe(
      z.string().min(1, "Message is empty.").max(MAX_MESSAGE_LENGTH, `Messages can be at most ${MAX_MESSAGE_LENGTH} characters.`),
    ),
});

/**
 * Sends a message. Idempotent: retrying with the same clientMsgId returns the original message,
 * so reconnects and offline-queue replays never create duplicates.
 */
export async function sendMessage(actor: Actor, input: z.input<typeof sendMessageInput>): Promise<MessageDTO> {
  const parsed = sendMessageInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid message.");
  const { conversationId, clientMsgId, body } = parsed.data;

  const me = await loadMembership(actor, conversationId);
  const conv = me.conversation;
  if (conv.archivedAt) throw invalid("This channel is archived and read-only.");
  if (conv.isAnnouncement && me.role !== "ADMIN" && !can(actor, "announcement.post")) {
    throw forbidden("Only admins can post in this announcement channel.");
  }

  const existing = await prisma.message.findUnique({
    where: { conversationId_senderId_clientMsgId: { conversationId, senderId: actor.userId, clientMsgId } },
  });
  if (existing) return toMessageDTO(existing);

  let message: MessageDTO;
  try {
    message = await prisma.$transaction(async (tx) => {
      const seq = await nextSeq(tx, conversationId);
      const created = await tx.message.create({ data: { conversationId, seq, senderId: actor.userId, clientMsgId, body } });
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId: actor.userId } },
        data: { lastReadSeq: seq, lastDeliveredSeq: seq },
      });
      return toMessageDTO(created);
    });
  } catch (e) {
    // A concurrent retry with the same clientMsgId won the race: return its message.
    if ((e as { code?: string }).code !== "P2002") throw e;
    const winner = await prisma.message.findUniqueOrThrow({
      where: { conversationId_senderId_clientMsgId: { conversationId, senderId: actor.userId, clientMsgId } },
    });
    return toMessageDTO(winner);
  }

  realtime().toConversation(conversationId, "message:new", message);
  realtime().toConversation(conversationId, "receipt:updated", {
    conversationId,
    userId: actor.userId,
    lastReadSeq: message.seq,
    lastDeliveredSeq: message.seq,
  });
  return message;
}

async function loadMessage(actor: Actor, messageId: string) {
  if (!z.string().uuid().safeParse(messageId).success) throw notFound("Message not found.");
  const msg = await prisma.message.findUnique({ where: { id: messageId } });
  if (!msg) throw notFound("Message not found.");
  const me = await loadMembership(actor, msg.conversationId); // throws NOT_FOUND for non-members
  return { msg, me };
}

export async function editMessage(actor: Actor, messageId: string, body: string): Promise<MessageDTO> {
  const parsed = sendMessageInput.shape.body.safeParse(body);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid message.");
  const { msg, me } = await loadMessage(actor, messageId);
  if (msg.senderId !== actor.userId || msg.kind !== "TEXT") throw forbidden("You can only edit your own messages.");
  if (msg.deletedAt) throw invalid("This message was deleted.");
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  if (parsed.data === msg.body) return toMessageDTO(msg);
  const updated = toMessageDTO(
    await prisma.message.update({ where: { id: msg.id }, data: { body: parsed.data, editedAt: new Date() } }),
  );
  realtime().toConversation(msg.conversationId, "message:updated", updated);
  return updated;
}

export async function deleteMessage(actor: Actor, messageId: string): Promise<MessageDTO> {
  const { msg } = await loadMessage(actor, messageId);
  const own = msg.senderId === actor.userId;
  // Department-scoped moderation needs department data on conversations (Phase 7); until then only "all" scope moderates.
  const moderator = scopeOf(actor, "message.delete.any") === "all";
  if (msg.kind !== "TEXT" || (!own && !moderator)) throw forbidden("You can only delete your own messages.");
  if (msg.deletedAt) return toMessageDTO(msg);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.message.update({ where: { id: msg.id }, data: { deletedAt: new Date() } });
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
    return toMessageDTO(row);
  });
  realtime().toConversation(msg.conversationId, "message:updated", updated);
  return updated;
}

export const PAGE_SIZE = 50;

/** Message history in ascending seq order. Use `beforeSeq` to page back, `afterSeq` to catch up. */
export async function listMessages(
  actor: Actor,
  conversationId: string,
  opts: { beforeSeq?: number; afterSeq?: number; limit?: number } = {},
): Promise<{ messages: MessageDTO[]; hasMore: boolean }> {
  await loadMembership(actor, conversationId);
  const limit = Math.min(Math.max(opts.limit ?? PAGE_SIZE, 1), 200);
  if (opts.afterSeq !== undefined) {
    const rows = await prisma.message.findMany({
      where: { conversationId, seq: { gt: opts.afterSeq } },
      orderBy: { seq: "asc" },
      take: limit + 1,
    });
    return { messages: rows.slice(0, limit).map(toMessageDTO), hasMore: rows.length > limit };
  }
  const rows = await prisma.message.findMany({
    where: { conversationId, ...(opts.beforeSeq !== undefined ? { seq: { lt: opts.beforeSeq } } : {}) },
    orderBy: { seq: "desc" },
    take: limit + 1,
  });
  return { messages: rows.slice(0, limit).reverse().map(toMessageDTO), hasMore: rows.length > limit };
}

/** Messages missed while disconnected, for every conversation the client was showing. */
export async function syncMessages(actor: Actor, conversations: { id: string; afterSeq: number }[]): Promise<MessageDTO[]> {
  const out: MessageDTO[] = [];
  for (const c of conversations.slice(0, 100)) {
    try {
      out.push(...(await listMessages(actor, c.id, { afterSeq: Math.max(0, Math.floor(c.afterSeq)), limit: 200 })).messages);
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
