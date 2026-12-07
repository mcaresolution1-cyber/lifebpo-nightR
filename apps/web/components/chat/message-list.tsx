"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useMembers, useMessageActions, useMessages } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useOutbox } from "@/lib/chat/stores";
import { dayLabel } from "./format";
import { type DeliveryState, type DisplayMessage, MessageItem } from "./message-item";

const GROUP_WINDOW_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 120;

export function MessageList({
  conversation,
  unreadAfterSeq,
  members,
  canModerate,
  onAtBottomChange,
}: {
  conversation: ConversationSummaryDTO;
  /** Snapshot of my read position when the conversation was opened (for the "Unread messages" divider). */
  unreadAfterSeq: number;
  members: ShellMember[];
  canModerate: boolean;
  onAtBottomChange: (atBottom: boolean) => void;
}) {
  const { myId, flushOutbox } = useChat();
  const { data, isLoading, isError, loadOlder, loadingOlder } = useMessages(conversation.id);
  const { data: convMembers } = useMembers(conversation.id);
  const actions = useMessageActions();
  const outbox = useOutbox((s) => s.items);
  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [dividerAbove, setDividerAbove] = useState(false);

  const people = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);

  // Server messages plus my unsent ones (optimistic), without duplicates.
  const messages: DisplayMessage[] = useMemo(() => {
    const server = data?.messages ?? [];
    const sentIds = new Set(server.filter((m) => m.senderId === myId).map((m) => m.clientMsgId));
    const pending = outbox
      .filter((o) => o.conversationId === conversation.id && o.senderId === myId && !sentIds.has(o.clientMsgId))
      .map<DisplayMessage>((o) => ({
        id: `pending:${o.clientMsgId}`,
        conversationId: o.conversationId,
        seq: Number.MAX_SAFE_INTEGER,
        senderId: myId,
        clientMsgId: o.clientMsgId,
        kind: "TEXT",
        body: o.body,
        meta: null,
        editedAt: null,
        deletedAt: null,
        createdAt: o.createdAt,
        pending: o.status === "failed" ? "failed" : "sending",
        error: o.error,
      }));
    return [...server, ...pending];
  }, [data, outbox, conversation.id, myId]);

  // Receipts: in a DM show per-message ticks; in groups show "Seen by" under my latest message.
  const others = useMemo(() => (convMembers ?? []).filter((m) => m.userId !== myId), [convMembers, myId]);
  const deliveryOf = useCallback(
    (m: DisplayMessage): DeliveryState | undefined => {
      if (m.senderId !== myId || m.kind !== "TEXT") return undefined;
      if (m.pending) return m.pending;
      if (conversation.kind === "SELF" || others.length === 0) return "sent";
      if (others.every((o) => o.lastReadSeq >= m.seq)) return "read";
      if (others.every((o) => o.lastDeliveredSeq >= m.seq)) return "delivered";
      return "sent";
    },
    [myId, others, conversation.kind],
  );
  const lastMine = [...messages].reverse().find((m) => m.senderId === myId && !m.pending && m.kind === "TEXT");
  const seenBy =
    lastMine && conversation.kind !== "DM" && conversation.kind !== "SELF"
      ? others.filter((o) => o.lastReadSeq >= lastMine.seq)
      : [];

  const firstUnreadSeq = messages.find((m) => !m.pending && m.seq > unreadAfterSeq && m.senderId !== myId)?.seq;

  // ── scrolling ──────────────────────────────────────────────
  const scrollToBottom = (smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  const initialPositioned = useRef(false);
  useLayoutEffect(() => {
    if (initialPositioned.current || !data) return;
    initialPositioned.current = true;
    if (dividerRef.current) dividerRef.current.scrollIntoView({ block: "center" });
    else scrollToBottom();
  }, [data]);

  // Keep the reading position when older messages are prepended.
  const firstId = messages[0]?.id;
  const prevScrollHeight = useRef(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevScrollHeight.current && el.scrollTop < 50) el.scrollTop += el.scrollHeight - prevScrollHeight.current;
    prevScrollHeight.current = 0;
  }, [firstId]);

  // Follow new messages when already at the bottom (or when I sent one).
  const lastId = messages.at(-1)?.id;
  const lastIsMine = messages.at(-1)?.senderId === myId;
  useLayoutEffect(() => {
    if (!initialPositioned.current) return;
    if (atBottom.current || lastIsMine) scrollToBottom();
    else setShowJump(true);
  }, [lastId, lastIsMine]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (bottom !== atBottom.current) {
      atBottom.current = bottom;
      onAtBottomChange(bottom);
    }
    if (bottom) setShowJump(false);
    const d = dividerRef.current;
    setDividerAbove(Boolean(d && d.getBoundingClientRect().bottom < el.getBoundingClientRect().top));
  };

  // Infinite scroll: load older messages when the top comes into view.
  useEffect(() => {
    const sentinel = topSentinel.current;
    const root = scroller.current;
    if (!sentinel || !root || !data?.hasMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && initialPositioned.current) {
          prevScrollHeight.current = root.scrollHeight;
          void loadOlder();
        }
      },
      { root, rootMargin: "200px 0px 0px 0px" },
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [data?.hasMore, loadOlder]);

  if (isLoading)
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Loading messages…</div>;
  if (isError)
    return <div className="flex flex-1 items-center justify-center text-sm text-destructive">Could not load messages.</div>;

  const readOnly = conversation.archived;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {firstUnreadSeq !== undefined && dividerAbove ? (
        <button
          type="button"
          className="absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground shadow"
          onClick={() => dividerRef.current?.scrollIntoView({ block: "center", behavior: "smooth" })}
        >
          <ArrowUpIcon className="size-3" /> Jump to unread
        </button>
      ) : null}
      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto pb-2"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={`Messages in ${conversation.name}`}
      >
        <div ref={topSentinel} />
        {data?.hasMore ? (
          <p className="py-3 text-center text-xs text-muted-foreground">{loadingOlder ? "Loading earlier messages…" : " "}</p>
        ) : (
          <p className="px-4 pt-6 pb-2 text-center text-sm text-muted-foreground">
            This is the beginning of {conversation.name}.
          </p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const showDivider = m.seq === firstUnreadSeq;
          const compact =
            !newDay &&
            !showDivider &&
            prev?.kind === "TEXT" &&
            m.kind === "TEXT" &&
            prev.senderId === m.senderId &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
          const person = m.senderId ? people.get(m.senderId) : undefined;
          return (
            <Fragment key={m.id}>
              {newDay ? (
                <div className="sticky top-0 z-[1] flex justify-center py-2" role="separator" aria-label={dayLabel(m.createdAt)}>
                  <span className="rounded-full border bg-background px-3 py-0.5 text-xs font-medium text-muted-foreground shadow-xs">
                    {dayLabel(m.createdAt)}
                  </span>
                </div>
              ) : null}
              {showDivider ? (
                <div ref={dividerRef} className="my-1 flex items-center gap-2 px-4" role="separator" aria-label="Unread messages">
                  <span className="h-px flex-1 bg-destructive/60" />
                  <span className="text-xs font-semibold text-destructive">Unread messages</span>
                  <span className="h-px flex-1 bg-destructive/60" />
                </div>
              ) : null}
              <MessageItem
                m={m}
                senderName={person?.name ?? (m.senderId ? "Former member" : "TeamHub")}
                senderImage={person?.image ?? null}
                compact={compact}
                mine={m.senderId === myId}
                delivery={deliveryOf(m)}
                canModerate={canModerate}
                readOnly={readOnly}
                onEdit={(id, body) => actions.edit.mutateAsync({ id, body })}
                onDelete={(id) => actions.remove.mutateAsync(id)}
                onMarkUnread={(seq) =>
                  actions.markUnread.mutate(
                    { conversationId: conversation.id, seq },
                    { onSuccess: () => toast.success("Marked as unread"), onError: (e) => toast.error(e.message) },
                  )
                }
                onRetry={(cid) => {
                  useOutbox.getState().update(cid, { status: "pending", error: undefined });
                  flushOutbox();
                }}
                onDiscard={(cid) => useOutbox.getState().remove(cid)}
              />
              {lastMine && m.id === lastMine.id && seenBy.length > 0 ? (
                <p
                  className="px-4 pl-15 text-right text-[11px] text-muted-foreground"
                  title={seenBy.map((s) => s.name).join(", ")}
                >
                  Seen by{" "}
                  {seenBy.length === others.length
                    ? "everyone"
                    : seenBy.length <= 3
                      ? seenBy.map((s) => s.name.split(" ")[0]).join(", ")
                      : `${seenBy.length} people`}
                </p>
              ) : null}
            </Fragment>
          );
        })}
      </div>
      {showJump ? (
        <Button
          size="sm"
          className="absolute right-4 bottom-3 rounded-full shadow"
          onClick={() => {
            scrollToBottom(true);
            setShowJump(false);
          }}
        >
          <ArrowDownIcon /> New messages
        </Button>
      ) : null}
    </div>
  );
}
