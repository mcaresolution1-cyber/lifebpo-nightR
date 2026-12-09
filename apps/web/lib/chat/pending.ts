"use client";

import type { DisplayMessage } from "@/components/chat/message-item";
import type { OutboxItem } from "./stores";

/** An unsent message from the outbox, shaped like a server message so it renders in place. */
export function pendingToDisplay(o: OutboxItem): DisplayMessage {
  return {
    id: `pending:${o.clientMsgId}`,
    conversationId: o.conversationId,
    seq: Number.MAX_SAFE_INTEGER,
    senderId: o.senderId,
    clientMsgId: o.clientMsgId,
    kind: "TEXT",
    body: o.body,
    content: o.content ?? null,
    meta: null,
    parentId: o.parentId ?? null,
    replyCount: 0,
    lastReplyAt: null,
    quoted: null,
    forwardedFrom: null,
    reactions: [],
    mentions: { userIds: [], channel: false, all: false },
    attachments: o.attachments ?? [],
    pinned: null,
    poll: null,
    editedAt: null,
    deletedAt: null,
    createdAt: o.createdAt,
    pending: o.status === "failed" ? "failed" : "sending",
    error: o.error,
  };
}
