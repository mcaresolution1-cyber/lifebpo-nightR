import type { Prisma } from "@teamhub/db";
import type { RichDoc } from "./content";
import type { AttachmentDTO, MessageDTO } from "./realtime-types";

/** Relations every MessageDTO needs. Use with every query that returns messages to clients. */
export const messageInclude = {
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: "asc" } },
  mentions: { select: { kind: true, userId: true } },
  attachments: { orderBy: { createdAt: "asc" } },
  pin: { select: { pinnedById: true, createdAt: true } },
  quoted: { select: { id: true, senderId: true, body: true, deletedAt: true } },
  forwardedFrom: { select: { senderId: true, createdAt: true, sender: { select: { name: true } } } },
} satisfies Prisma.MessageInclude;

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;
export type AttachmentRow = Prisma.AttachmentGetPayload<object>;

export function toAttachmentDTO(a: AttachmentRow): AttachmentDTO {
  return {
    id: a.id,
    conversationId: a.conversationId,
    messageId: a.messageId,
    uploaderId: a.uploaderId,
    name: a.name,
    mime: a.mime,
    size: a.size,
    width: a.width,
    height: a.height,
    hasThumb: a.thumbKey !== null,
    status: a.scanStatus,
    createdAt: a.createdAt.toISOString(),
  };
}

export function toMessageDTO(m: MessageRow): MessageDTO {
  const deleted = m.deletedAt !== null;
  const reactions = new Map<string, string[]>();
  if (!deleted) for (const r of m.reactions) reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.userId]);
  return {
    id: m.id,
    conversationId: m.conversationId,
    seq: m.seq,
    senderId: m.senderId,
    clientMsgId: m.clientMsgId,
    kind: m.kind,
    body: deleted ? "" : m.body,
    content: deleted ? null : ((m.content as RichDoc | null) ?? null),
    meta: deleted ? null : ((m.meta as Record<string, unknown> | null) ?? null),
    parentId: m.parentId,
    replyCount: m.replyCount,
    lastReplyAt: m.lastReplyAt?.toISOString() ?? null,
    quoted:
      deleted || !m.quoted
        ? null
        : {
            id: m.quoted.id,
            senderId: m.quoted.senderId,
            body: m.quoted.deletedAt ? "" : m.quoted.body.slice(0, 300),
            deleted: m.quoted.deletedAt !== null,
          },
    forwardedFrom:
      deleted || !m.forwardedFrom
        ? null
        : {
            senderId: m.forwardedFrom.senderId,
            senderName: m.forwardedFrom.sender?.name ?? null,
            createdAt: m.forwardedFrom.createdAt.toISOString(),
          },
    reactions: [...reactions].map(([emoji, userIds]) => ({ emoji, userIds })),
    mentions: {
      userIds: deleted ? [] : m.mentions.filter((x) => x.kind === "USER" && x.userId).map((x) => x.userId!),
      channel: !deleted && m.mentions.some((x) => x.kind === "CHANNEL"),
      all: !deleted && m.mentions.some((x) => x.kind === "ALL"),
    },
    attachments: deleted ? [] : m.attachments.map(toAttachmentDTO),
    pinned: !deleted && m.pin ? { byId: m.pin.pinnedById, at: m.pin.createdAt.toISOString() } : null,
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}
