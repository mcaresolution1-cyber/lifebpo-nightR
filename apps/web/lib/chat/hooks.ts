"use client";

import type { RichDoc } from "@teamhub/core/content";
import type { AttachmentDTO, ConversationSummaryDTO, MessageDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api } from "./api-client";
import { setMyReadSeq, upsertMessages } from "./cache";
import { type ConversationMemberDTO, type FavoriteDTO, keys, type MessagesCache, type ThreadCache } from "./keys";
import { useChat } from "./realtime-provider";
import { useOutbox } from "./stores";

export function useConversations(initialData?: ConversationSummaryDTO[]) {
  const { slug } = useChat();
  return useQuery({
    queryKey: keys.conversations(slug),
    queryFn: () => api<ConversationSummaryDTO[]>(`/api/w/${slug}/conversations`),
    initialData,
  });
}

export function useConversationSummary(id: string, initialData?: ConversationSummaryDTO) {
  const { slug } = useChat();
  return useQuery({
    queryKey: keys.conversation(slug, id),
    queryFn: () => api<ConversationSummaryDTO>(`/api/w/${slug}/conversations/${id}`),
    initialData,
  });
}

export function useMembers(id: string, enabled = true) {
  const { slug } = useChat();
  return useQuery({
    queryKey: keys.members(id),
    queryFn: () => api<ConversationMemberDTO[]>(`/api/w/${slug}/conversations/${id}/members`),
    enabled,
  });
}

export function useMessages(id: string) {
  const { slug } = useChat();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: keys.messages(id),
    queryFn: () => api<MessagesCache>(`/api/w/${slug}/conversations/${id}/messages`),
    staleTime: Number.POSITIVE_INFINITY, // kept fresh by socket events and reconnect sync
  });
  const [loading, setLoading] = useState<"older" | "newer" | null>(null);
  const base = `/api/w/${slug}/conversations/${id}/messages`;

  const loadOlder = useCallback(async () => {
    const current = qc.getQueryData<MessagesCache>(keys.messages(id));
    const first = current?.messages[0];
    if (!current || !current.hasMore || !first || loading) return;
    setLoading("older");
    try {
      const page = await api<MessagesCache>(`${base}?before=${first.seq}`);
      qc.setQueryData<MessagesCache>(keys.messages(id), (prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.messages.map((m) => m.id));
        return { ...prev, hasMore: page.hasMore, messages: [...page.messages.filter((m) => !seen.has(m.id)), ...prev.messages] };
      });
    } finally {
      setLoading(null);
    }
  }, [qc, id, base, loading]);

  /** After a jump to an older message: load the next page towards the present. */
  const loadNewer = useCallback(async () => {
    const current = qc.getQueryData<MessagesCache>(keys.messages(id));
    const last = current?.messages.at(-1);
    if (!current?.hasNewer || !last || loading) return;
    setLoading("newer");
    try {
      const page = await api<MessagesCache>(`${base}?after=${last.seq}`);
      qc.setQueryData<MessagesCache>(keys.messages(id), (prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.messages.map((m) => m.id));
        return {
          ...prev,
          hasNewer: page.hasNewer,
          messages: [...prev.messages, ...page.messages.filter((m) => !seen.has(m.id))],
        };
      });
    } finally {
      setLoading(null);
    }
  }, [qc, id, base, loading]);

  /** Shows a window around a message (search results, links, quotes). Returns false if it no longer exists. */
  const jumpTo = useCallback(
    async (messageId: string) => {
      const current = qc.getQueryData<MessagesCache>(keys.messages(id));
      if (current?.messages.some((m) => m.id === messageId)) return true;
      try {
        const page = await api<MessagesCache>(`${base}?around=${messageId}&limit=60`);
        qc.setQueryData<MessagesCache>(keys.messages(id), page);
        return true;
      } catch {
        return false;
      }
    },
    [qc, id, base],
  );

  /** Back to the latest messages after a jump. */
  const jumpToLatest = useCallback(() => qc.resetQueries({ queryKey: keys.messages(id) }), [qc, id]);

  return {
    ...query,
    loadOlder,
    loadNewer,
    jumpTo,
    jumpToLatest,
    loadingOlder: loading === "older",
    loadingNewer: loading === "newer",
  };
}

export function useThread(rootId: string | null) {
  const { slug } = useChat();
  return useQuery({
    queryKey: keys.thread(rootId ?? "none"),
    queryFn: () => api<ThreadCache>(`/api/w/${slug}/messages/${rootId}/thread`),
    enabled: Boolean(rootId),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function usePins(conversationId: string, enabled = true) {
  const { slug } = useChat();
  return useQuery({
    queryKey: keys.pins(conversationId),
    queryFn: () => api<MessageDTO[]>(`/api/w/${slug}/conversations/${conversationId}/pins`),
    enabled,
  });
}

export function useFavorites() {
  const { slug } = useChat();
  return useQuery({ queryKey: keys.favorites(slug), queryFn: () => api<FavoriteDTO[]>(`/api/w/${slug}/favorites`) });
}

export interface OutgoingMessage {
  content: RichDoc;
  body: string;
  parentId?: string;
  quotedId?: string;
  attachments?: AttachmentDTO[];
}

/** Optimistic send: the message shows immediately and is retried until the server answers. */
export function useSendMessage(conversationId: string) {
  const { slug, myId, flushOutbox } = useChat();
  return useCallback(
    (msg: OutgoingMessage) => {
      if (!msg.body.trim() && !msg.attachments?.length) return;
      useOutbox.getState().add({
        clientMsgId: crypto.randomUUID(),
        conversationId,
        workspaceSlug: slug,
        senderId: myId,
        body: msg.body,
        content: msg.content,
        parentId: msg.parentId,
        quotedId: msg.quotedId,
        attachments: msg.attachments,
        createdAt: new Date().toISOString(),
      });
      flushOutbox();
    },
    [conversationId, slug, myId, flushOutbox],
  );
}

export function useMessageActions() {
  const { slug } = useChat();
  const qc = useQueryClient();
  const apply = (m: MessageDTO) => upsertMessages(qc, m.conversationId, [m]);
  const url = (id: string, rest = "") => `/api/w/${slug}/messages/${id}${rest}`;
  const edit = useMutation({
    mutationFn: ({ id, content }: { id: string; content: RichDoc }) =>
      api<MessageDTO>(url(id), { method: "PATCH", body: { content } }),
    onSuccess: apply,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<MessageDTO>(url(id), { method: "DELETE" }),
    onSuccess: apply,
  });
  const markUnread = useMutation({
    mutationFn: ({ conversationId, seq }: { conversationId: string; seq: number }) =>
      api(`/api/w/${slug}/conversations/${conversationId}/actions`, { method: "POST", body: { action: "unread", seq } }),
    onSuccess: (_d, v) => setMyReadSeq(qc, slug, v.conversationId, v.seq - 1, true),
  });
  const react = useMutation({
    mutationFn: ({ id, emoji, on }: { id: string; emoji: string; on: boolean }) =>
      api<MessageDTO>(url(id, "/reactions"), { method: "POST", body: { emoji, on } }),
    onSuccess: apply,
  });
  const pin = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) =>
      api<MessageDTO>(url(id, "/pin"), { method: "POST", body: { pinned } }),
    onSuccess: apply,
  });
  const favorite = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api(url(id, "/favorite"), { method: "POST", body: { on } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.favorites(slug) }),
  });
  const forward = useMutation({
    mutationFn: ({ id, conversationIds }: { id: string; conversationIds: string[] }) =>
      api<MessageDTO[]>(url(id, "/forward"), { method: "POST", body: { conversationIds, clientMsgId: crypto.randomUUID() } }),
    onSuccess: (msgs) => msgs.forEach(apply),
  });
  return { edit, remove, markUnread, react, pin, favorite, forward };
}

export function useConversationActions(id: string) {
  const { slug } = useChat();
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
    void qc.invalidateQueries({ queryKey: keys.conversation(slug, id) });
    void qc.invalidateQueries({ queryKey: keys.members(id) });
  };
  const action = (action: string) => () =>
    api(`/api/w/${slug}/conversations/${id}/actions`, { method: "POST", body: { action } }).then(refresh);
  return {
    join: action("join"),
    leave: action("leave"),
    hide: action("hide"),
    patch: (body: {
      name?: string;
      purpose?: string;
      archived?: boolean;
      pinned?: boolean;
      icon?: string | null;
      color?: ConversationSummaryDTO["color"];
    }) => api<ConversationSummaryDTO>(`/api/w/${slug}/conversations/${id}`, { method: "PATCH", body }).then(refresh),
    addMembers: (userIds: string[]) =>
      api(`/api/w/${slug}/conversations/${id}/members`, { method: "POST", body: { userIds } }).then(refresh),
    removeMember: (userId: string) =>
      api(`/api/w/${slug}/conversations/${id}/members/${userId}`, { method: "DELETE" }).then(refresh),
    setAdmin: (userId: string, admin: boolean) =>
      api(`/api/w/${slug}/conversations/${id}/members/${userId}`, { method: "PATCH", body: { admin } }).then(refresh),
  };
}

/** A conversation's download and forwarding restrictions (from the chat list; enforced by the server too). */
export function useRestrictions(conversationId: string | undefined) {
  const { data } = useConversations();
  const c = conversationId ? data?.find((x) => x.id === conversationId) : undefined;
  return { download: c?.restrictDownload ?? false, forward: c?.restrictForward ?? false };
}
