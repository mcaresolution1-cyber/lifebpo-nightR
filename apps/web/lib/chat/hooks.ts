"use client";

import type { ConversationSummaryDTO, MessageDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { api } from "./api-client";
import { setMyReadSeq, upsertMessages } from "./cache";
import { type ConversationMemberDTO, keys, type MessagesCache } from "./keys";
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
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadOlder = useCallback(async () => {
    const current = qc.getQueryData<MessagesCache>(keys.messages(id));
    const first = current?.messages[0];
    if (!current || !current.hasMore || !first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api<MessagesCache>(`/api/w/${slug}/conversations/${id}/messages?before=${first.seq}`);
      qc.setQueryData<MessagesCache>(keys.messages(id), (prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.messages.map((m) => m.id));
        return { hasMore: page.hasMore, messages: [...page.messages.filter((m) => !seen.has(m.id)), ...prev.messages] };
      });
    } finally {
      setLoadingOlder(false);
    }
  }, [qc, id, slug, loadingOlder]);
  return { ...query, loadOlder, loadingOlder };
}

/** Optimistic send: the message shows immediately and is retried until the server answers. */
export function useSendMessage(conversationId: string) {
  const { slug, myId, flushOutbox } = useChat();
  return useCallback(
    (body: string) => {
      const text = body.trim();
      if (!text) return;
      useOutbox.getState().add({
        clientMsgId: crypto.randomUUID(),
        conversationId,
        workspaceSlug: slug,
        senderId: myId,
        body: text,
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
  const edit = useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) =>
      api<MessageDTO>(`/api/w/${slug}/messages/${id}`, { method: "PATCH", body: { body } }),
    onSuccess: apply,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<MessageDTO>(`/api/w/${slug}/messages/${id}`, { method: "DELETE" }),
    onSuccess: apply,
  });
  const markUnread = useMutation({
    mutationFn: ({ conversationId, seq }: { conversationId: string; seq: number }) =>
      api(`/api/w/${slug}/conversations/${conversationId}/actions`, { method: "POST", body: { action: "unread", seq } }),
    onSuccess: (_d, v) => setMyReadSeq(qc, slug, v.conversationId, v.seq - 1, true),
  });
  return { edit, remove, markUnread };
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
    patch: (body: { name?: string; purpose?: string; archived?: boolean; pinned?: boolean }) =>
      api<ConversationSummaryDTO>(`/api/w/${slug}/conversations/${id}`, { method: "PATCH", body }).then(refresh),
    addMembers: (userIds: string[]) =>
      api(`/api/w/${slug}/conversations/${id}/members`, { method: "POST", body: { userIds } }).then(refresh),
    removeMember: (userId: string) =>
      api(`/api/w/${slug}/conversations/${id}/members/${userId}`, { method: "DELETE" }).then(refresh),
    setAdmin: (userId: string, admin: boolean) =>
      api(`/api/w/${slug}/conversations/${id}/members/${userId}`, { method: "PATCH", body: { admin } }).then(refresh),
  };
}
