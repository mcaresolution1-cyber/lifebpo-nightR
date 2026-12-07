"use client";

import type { ConversationSummaryDTO, MessageDTO, ReceiptDTO } from "@teamhub/core/realtime-types";
import type { QueryClient } from "@tanstack/react-query";
import { type ConversationMemberDTO, keys, type MessagesCache } from "./keys";

/** Inserts or replaces messages in a conversation cache, keeping seq order and no duplicates. */
export function upsertMessages(qc: QueryClient, conversationId: string, incoming: MessageDTO[]) {
  if (incoming.length === 0) return;
  qc.setQueryData<MessagesCache>(keys.messages(conversationId), (prev) => {
    if (!prev) return prev; // not loaded yet: it will be fetched fresh when opened
    const byId = new Map(prev.messages.map((m) => [m.id, m]));
    for (const m of incoming) byId.set(m.id, m);
    return { ...prev, messages: [...byId.values()].sort((a, b) => a.seq - b.seq) };
  });
}

/** Updates the sidebar list when a message arrives. */
export function applyMessageToList(
  qc: QueryClient,
  slug: string,
  m: MessageDTO,
  opts: { myId: string; viewing: boolean; senderName?: string | null },
): boolean {
  let found = false;
  qc.setQueryData<ConversationSummaryDTO[]>(keys.conversations(slug), (prev) => {
    if (!prev) return prev;
    const next = prev.map((c) => {
      if (c.id !== m.conversationId) return c;
      found = true;
      if (m.seq < c.lastSeq) return c;
      const mine = m.senderId === opts.myId;
      const lastReadSeq = mine || opts.viewing ? Math.max(c.lastReadSeq, m.seq) : c.lastReadSeq;
      return {
        ...c,
        lastSeq: m.seq,
        lastReadSeq,
        unread: Math.max(0, m.seq - lastReadSeq),
        lastMessageAt: m.createdAt,
        lastMessage: {
          body: m.body,
          senderId: m.senderId,
          senderName: opts.senderName ?? c.lastMessage?.senderName ?? null,
          createdAt: m.createdAt,
          deleted: m.deletedAt !== null,
        },
      };
    });
    return next.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
  });
  return found;
}

export function setMyReadSeq(qc: QueryClient, slug: string, conversationId: string, seq: number, force = false) {
  qc.setQueryData<ConversationSummaryDTO[]>(keys.conversations(slug), (prev) =>
    prev?.map((c) => {
      if (c.id !== conversationId) return c;
      const lastReadSeq = force ? seq : Math.max(c.lastReadSeq, seq);
      return { ...c, lastReadSeq, unread: Math.max(0, c.lastSeq - lastReadSeq) };
    }),
  );
}

export function applyReceipt(qc: QueryClient, r: ReceiptDTO) {
  qc.setQueryData<ConversationMemberDTO[]>(keys.members(r.conversationId), (prev) =>
    prev?.map((m) =>
      m.userId === r.userId
        ? {
            ...m,
            lastReadSeq: Math.max(m.lastReadSeq, r.lastReadSeq),
            lastDeliveredSeq: Math.max(m.lastDeliveredSeq, r.lastDeliveredSeq),
          }
        : m,
    ),
  );
}
