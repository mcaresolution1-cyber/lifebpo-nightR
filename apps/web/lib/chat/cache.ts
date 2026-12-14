"use client";

import type { ConversationSummaryDTO, MessageDTO, ReceiptDTO } from "@teamhub/core/realtime-types";
import type { QueryClient } from "@tanstack/react-query";
import { type ConversationMemberDTO, keys, type MessagesCache, type ThreadCache } from "./keys";

const bySeq = (a: MessageDTO, b: MessageDTO) => a.seq - b.seq;

/**
 * Poll results pushed to a whole conversation do not say what I voted in anonymous polls (myVotes is null):
 * keep what we knew. In open polls my choices can be read from the voter lists.
 */
function withMyVotes(next: MessageDTO, prev: MessageDTO | undefined, myId: string | undefined): MessageDTO {
  if (!next.poll || next.poll.myVotes !== null) return next;
  const known = prev?.poll?.myVotes ?? null;
  const derived =
    !next.poll.anonymous && myId ? next.poll.options.filter((o) => o.voterIds.includes(myId)).map((o) => o.id) : known;
  return { ...next, poll: { ...next.poll, myVotes: derived } };
}

let currentUserId: string | undefined;
/** Set once by the realtime provider, so cached polls can show my own votes. */
export function setCacheUser(id: string) {
  currentUserId = id;
}

/**
 * Inserts or replaces messages in the caches they belong to: thread replies go to their thread,
 * everything else to the conversation timeline. Duplicates are replaced, order is by seq.
 */
export function upsertMessages(qc: QueryClient, conversationId: string, incoming: MessageDTO[]) {
  if (incoming.length === 0) return;
  const roots = incoming.filter((m) => !m.parentId);
  const replies = incoming.filter((m) => m.parentId);

  if (roots.length) {
    qc.setQueryData<MessagesCache>(keys.messages(conversationId), (prev) => {
      if (!prev) return prev; // not loaded yet: it will be fetched fresh when opened
      const byId = new Map(prev.messages.map((m) => [m.id, m]));
      // Viewing an older window (after a jump): only update what is shown, newer messages load on scroll.
      const maxSeq = prev.hasNewer ? (prev.messages.at(-1)?.seq ?? 0) : Number.POSITIVE_INFINITY;
      for (const m of roots) if (byId.has(m.id) || m.seq <= maxSeq) byId.set(m.id, withMyVotes(m, byId.get(m.id), currentUserId));
      return { ...prev, messages: [...byId.values()].sort(bySeq) };
    });
    // Thread roots are also shown at the top of their thread panel.
    for (const m of roots) {
      qc.setQueryData<ThreadCache>(keys.thread(m.id), (prev) =>
        prev ? { ...prev, root: withMyVotes(m, prev.root, currentUserId) } : prev,
      );
    }
  }
  const byThread = new Map<string, MessageDTO[]>();
  for (const r of replies) byThread.set(r.parentId!, [...(byThread.get(r.parentId!) ?? []), r]);
  for (const [rootId, list] of byThread) {
    qc.setQueryData<ThreadCache>(keys.thread(rootId), (prev) => {
      if (!prev) return prev;
      const byId = new Map(prev.replies.map((m) => [m.id, m]));
      for (const m of list) byId.set(m.id, m);
      return { ...prev, replies: [...byId.values()].sort(bySeq) };
    });
  }
  // Pinned lists show message content too.
  qc.setQueryData<MessageDTO[]>(keys.pins(conversationId), (prev) => {
    if (!prev) return prev;
    let next = prev.map((p) => incoming.find((m) => m.id === p.id) ?? p).filter((m) => m.pinned && !m.deletedAt);
    for (const m of incoming) if (m.pinned && !m.deletedAt && !next.some((p) => p.id === m.id)) next = [m, ...next];
    return next;
  });
}

const mentionsMe = (m: MessageDTO, myId: string) => m.mentions.userIds.includes(myId) || m.mentions.channel || m.mentions.all;

/** Updates the sidebar list when a message arrives. Returns false when the conversation is not in the list. */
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
      // Thread replies move the conversation up but do not change its preview or unread count.
      if (m.parentId) return { ...c, lastSeq: Math.max(c.lastSeq, m.seq), lastMessageAt: m.createdAt };
      if (m.seq < c.lastSeq) return c;
      const mine = m.senderId === opts.myId;
      const counts = !mine && !opts.viewing && m.kind !== "SYSTEM";
      return {
        ...c,
        lastSeq: m.seq,
        lastReadSeq: mine || opts.viewing ? Math.max(c.lastReadSeq, m.seq) : c.lastReadSeq,
        unread: counts ? c.unread + 1 : mine || opts.viewing ? 0 : c.unread,
        mentions: counts && mentionsMe(m, opts.myId) ? c.mentions + 1 : mine || opts.viewing ? 0 : c.mentions,
        lastMessageAt: m.createdAt,
        lastMessage: {
          body:
            m.body || (m.attachments.length ? `${m.attachments.length === 1 ? "A file" : `${m.attachments.length} files`}` : ""),
          senderId: m.senderId,
          senderName: opts.senderName ?? c.lastMessage?.senderName ?? null,
          createdAt: m.createdAt,
          deleted: m.deletedAt !== null,
          system: m.kind === "SYSTEM",
        },
      };
    });
    return next.sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
  });
  return found;
}

/** Optimistically marks a conversation read up to `seq`. The server recounts on the next refresh. */
export function setMyReadSeq(qc: QueryClient, slug: string, conversationId: string, seq: number, force = false) {
  qc.setQueryData<ConversationSummaryDTO[]>(keys.conversations(slug), (prev) =>
    prev?.map((c) => {
      if (c.id !== conversationId) return c;
      const lastReadSeq = force ? seq : Math.max(c.lastReadSeq, seq);
      const caughtUp = lastReadSeq >= c.lastSeq;
      return { ...c, lastReadSeq, unread: caughtUp ? 0 : c.unread, mentions: caughtUp ? 0 : c.mentions };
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
