"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { useFavorites, useThread } from "@/lib/chat/hooks";
import { pendingToDisplay } from "@/lib/chat/pending";
import { useChat } from "@/lib/chat/realtime-provider";
import { useJump, useOutbox } from "@/lib/chat/stores";
import { Composer } from "./composer";
import { type DisplayMessage, MessageItem } from "./message-item";
import { TypingIndicator } from "./typing-indicator";
import { useT } from "@/lib/i18n/client";

export function ThreadPanel({
  conversation,
  rootId,
  members,
  canModerate,
  canPin,
  disabledReason,
  highlightId,
  onClose,
}: {
  conversation: ConversationSummaryDTO;
  rootId: string;
  members: ShellMember[];
  canModerate: boolean;
  canPin: boolean;
  disabledReason?: string;
  /** A reply to scroll to (from a link or search result). */
  highlightId?: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const { slug, myId, flushOutbox } = useChat();
  const { data, isLoading, isError } = useThread(rootId);
  const { data: favorites } = useFavorites();
  const outbox = useOutbox((s) => s.items);
  const scroller = useRef<HTMLDivElement>(null);
  const people = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const favoriteIds = useMemo(() => new Set((favorites ?? []).map((f) => f.message.id)), [favorites]);

  const replies: DisplayMessage[] = useMemo(() => {
    const server = data?.replies ?? [];
    const sent = new Set(server.filter((m) => m.senderId === myId).map((m) => m.clientMsgId));
    const pending = outbox
      .filter((o) => o.parentId === rootId && o.senderId === myId && !sent.has(o.clientMsgId))
      .map(pendingToDisplay);
    return [...server, ...pending];
  }, [data, outbox, rootId, myId]);

  // Mark the thread read when it opens and whenever new replies arrive while it is open.
  const lastReplyId = data?.replies.at(-1)?.id;
  useEffect(() => {
    if (!data) return;
    void api(`/api/w/${slug}/messages/${rootId}/thread`, { method: "POST" }).catch(() => {});
  }, [slug, rootId, lastReplyId, data]);

  // Stay at the newest reply, or go to the linked one.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !data) return;
    const target = highlightId ? el.querySelector(`[data-message-id="${CSS.escape(highlightId)}"]`) : null;
    if (target) target.scrollIntoView({ block: "center" });
    else el.scrollTop = el.scrollHeight;
  }, [replies.length, data, highlightId]);

  const onJump = useCallback(
    (messageId: string) => {
      // Quotes point at messages in the same conversation: the main timeline handles the jump.
      useJump.getState().jump(conversation.id, messageId);
    },
    [conversation.id],
  );
  const onRetry = useCallback(
    (cid: string) => {
      useOutbox.getState().update(cid, { status: "pending", error: undefined });
      flushOutbox();
    },
    [flushOutbox],
  );
  const onDiscard = useCallback((cid: string) => useOutbox.getState().remove(cid), []);

  const item = (m: DisplayMessage, compact = false) => {
    const person = m.senderId ? people.get(m.senderId) : undefined;
    return (
      <MessageItem
        key={m.id}
        m={m}
        senderName={person?.name ?? (m.senderId ? t("Former member") : "TeamHub")}
        senderImage={person?.image ?? null}
        senderRole={person?.role}
        compact={compact}
        mine={m.senderId === myId}
        delivery={m.senderId === myId && m.pending ? m.pending : undefined}
        canModerate={canModerate}
        canPin={canPin}
        readOnly={conversation.archived}
        favorited={favoriteIds.has(m.id)}
        inThread
        highlighted={highlightId === m.id}
        onJump={onJump}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />
    );
  };

  return (
    <aside
      className="flex h-full w-full flex-col border-s bg-background sm:w-[26rem]"
      aria-label={t("Thread")}
      data-testid="thread-panel"
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{t("Thread")}</h3>
          <p className="truncate text-xs text-muted-foreground">{conversation.name}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={t("Close thread")} onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {isLoading ? (
          <p className="p-4 text-sm text-muted-foreground">{t("Loading thread…")}</p>
        ) : isError || !data ? (
          <p className="p-4 text-sm text-destructive">{t("This thread is not available.")}</p>
        ) : (
          <>
            {item(data.root)}
            <div className="my-2 flex items-center gap-2 px-4" role="separator">
              <span className="text-xs text-muted-foreground">
                {data.root.replyCount} {data.root.replyCount === 1 ? "reply" : "replies"}
              </span>
              <span className="h-px flex-1 bg-border" />
            </div>
            {replies.map((m, i) => {
              const prev = replies[i - 1];
              const compact =
                Boolean(prev) &&
                prev!.senderId === m.senderId &&
                new Date(m.createdAt).getTime() - new Date(prev!.createdAt).getTime() < 5 * 60_000;
              return item(m, compact);
            })}
          </>
        )}
      </div>
      {data && !data.root.deletedAt ? (
        <>
          <TypingIndicator conversationId={conversation.id} threadId={rootId} />
          <Composer
            key={rootId}
            conversationId={conversation.id}
            threadId={rootId}
            placeholder={t("Reply in thread")}
            disabledReason={disabledReason}
            allowSpecialMentions={conversation.kind === "CHANNEL"}
          />
        </>
      ) : null}
    </aside>
  );
}
