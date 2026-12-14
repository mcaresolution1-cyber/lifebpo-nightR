import { prisma } from "@teamhub/db";
import { z } from "zod";
import { type Actor, can } from "./context";
import { loadMembership, nextSeq, stampActivity } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { assertCanPost } from "./messages";
import { messageInclude, toMessageDTO } from "./message-dto";
import { queueMessageNotifications } from "./notify-queue";
import type { MessageDTO } from "./realtime-types";

export const MAX_POLL_OPTIONS = 10;

export const pollInput = z.object({
  clientMsgId: z.string().min(8).max(64),
  question: z.string().trim().min(1, "Ask a question.").max(300, "Questions can be at most 300 characters."),
  options: z
    .array(z.string().trim().max(100, "Options can be at most 100 characters."))
    .transform((o) => o.filter(Boolean))
    .refine((o) => o.length >= 2, "Add at least two options.")
    .refine((o) => o.length <= MAX_POLL_OPTIONS, `At most ${MAX_POLL_OPTIONS} options.`)
    .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, "Options must be different."),
  multi: z.boolean().default(false),
  anonymous: z.boolean().default(false),
  /** ISO time after which no more votes are accepted. */
  closesAt: z.string().datetime({ offset: true }).nullish(),
});

/** Posts a poll in a conversation. Idempotent per clientMsgId, like sending a message. */
export async function createPoll(actor: Actor, conversationId: string, input: unknown): Promise<MessageDTO> {
  const parsed = pollInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid poll.");
  const { clientMsgId, question, options, multi, anonymous } = parsed.data;
  const me = await loadMembership(actor, conversationId);
  const existing = await prisma.message.findUnique({
    where: { conversationId_senderId_clientMsgId: { conversationId, senderId: actor.userId, clientMsgId } },
    include: messageInclude,
  });
  if (existing) return toMessageDTO(existing, actor.userId);
  assertCanPost(actor, me);
  const closesAt = parsed.data.closesAt ? new Date(parsed.data.closesAt) : null;
  if (closesAt && closesAt.getTime() < Date.now() + 60_000) throw invalid("The closing time must be in the future.");
  if (closesAt && closesAt.getTime() > Date.now() + 366 * 24 * 3600_000) throw invalid("Polls can stay open for a year at most.");

  let message: MessageDTO;
  try {
    message = await prisma.$transaction(async (tx) => {
      const seq = await nextSeq(tx, conversationId);
      const created = await tx.message.create({
        data: {
          conversationId,
          seq,
          senderId: actor.userId,
          clientMsgId,
          kind: "POLL",
          // The question and options make polls searchable and give notifications a preview.
          body: `📊 ${question}\n${options.map((o) => `• ${o}`).join("\n")}`,
          poll: {
            create: {
              question,
              multi,
              anonymous,
              closesAt,
              options: { create: options.map((text, position) => ({ text, position })) },
            },
          },
        },
      });
      await tx.conversationMember.update({
        where: { conversationId_userId: { conversationId, userId: actor.userId } },
        data: { lastReadSeq: seq, lastDeliveredSeq: seq },
      });
      return toMessageDTO(
        await tx.message.findUniqueOrThrow({ where: { id: created.id }, include: messageInclude }),
        actor.userId,
      );
    });
  } catch (e) {
    if ((e as { code?: string }).code !== "P2002") throw e;
    const again = await prisma.message.findUniqueOrThrow({
      where: { conversationId_senderId_clientMsgId: { conversationId, senderId: actor.userId, clientMsgId } },
      include: messageInclude,
    });
    return toMessageDTO(again, actor.userId);
  }
  realtime().toConversation(conversationId, "message:new", {
    ...message,
    poll: message.poll && { ...message.poll, myVotes: null },
  });
  realtime().toConversation(conversationId, "receipt:updated", {
    conversationId,
    userId: actor.userId,
    lastReadSeq: message.seq,
    lastDeliveredSeq: message.seq,
  });
  queueMessageNotifications(message.id);
  return message;
}

async function loadPoll(actor: Actor, messageId: string) {
  if (!z.string().uuid().safeParse(messageId).success) throw notFound("Poll not found.");
  const poll = await prisma.poll.findUnique({
    where: { messageId },
    include: { message: { select: { conversationId: true, senderId: true, deletedAt: true } }, options: true },
  });
  if (!poll || poll.message.deletedAt) throw notFound("Poll not found.");
  const me = await loadMembership(actor, poll.message.conversationId); // NOT_FOUND for non-members
  return { poll, me };
}

export const isPollClosed = (p: { closedAt: Date | null; closesAt: Date | null }, now = new Date()) =>
  p.closedAt !== null || (p.closesAt !== null && p.closesAt <= now);

/** Pushes the poll's new results to the conversation, and returns them with my own votes. */
async function publishPoll(actor: Actor, messageId: string): Promise<MessageDTO> {
  const row = await prisma.message.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
  realtime().toConversation(row.conversationId, "message:updated", toMessageDTO(row));
  return toMessageDTO(row, actor.userId);
}

/** Replaces my votes. An empty list withdraws my vote. Single-choice polls take at most one option. */
export async function votePoll(actor: Actor, messageId: string, optionIds: unknown): Promise<MessageDTO> {
  const ids = z.array(z.string().uuid()).max(MAX_POLL_OPTIONS).safeParse(optionIds);
  if (!ids.success) throw invalid("Invalid choice.");
  const { poll, me } = await loadPoll(actor, messageId);
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  if (isPollClosed(poll)) throw invalid("This poll is closed.");
  const chosen = [...new Set(ids.data)];
  if (!poll.multi && chosen.length > 1) throw invalid("Choose one option.");
  const valid = new Set(poll.options.map((o) => o.id));
  if (chosen.some((id) => !valid.has(id))) throw invalid("Invalid choice.");
  await prisma.$transaction(async (tx) => {
    await tx.pollVote.deleteMany({ where: { pollId: messageId, userId: actor.userId } });
    if (chosen.length) {
      await tx.pollVote.createMany({
        data: chosen.map((optionId) => ({ pollId: messageId, optionId, userId: actor.userId })),
        skipDuplicates: true,
      });
    }
  });
  return publishPoll(actor, messageId);
}

/** Closes a poll early. Its author, channel admins and moderators may. */
export async function closePoll(actor: Actor, messageId: string): Promise<MessageDTO> {
  const { poll, me } = await loadPoll(actor, messageId);
  const allowed = poll.message.senderId === actor.userId || me.role === "ADMIN" || can(actor, "message.delete.any");
  if (!allowed) throw forbidden("Only the poll's author or a channel admin can close it.");
  if (isPollClosed(poll)) return publishPoll(actor, messageId);
  await prisma.poll.update({ where: { messageId }, data: { closedAt: new Date() } });
  const out = await publishPoll(actor, messageId);
  await stampActivity(poll.message.conversationId, actor.userId, (n) => `${n} closed the poll.`, {
    type: "poll_closed",
    messageId,
  });
  return out;
}
