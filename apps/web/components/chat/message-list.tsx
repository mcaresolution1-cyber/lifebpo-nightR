"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { useFavorites, useMembers, useMessageActions, useMessages } from "@/lib/chat/hooks";
import { pendingToDisplay } from "@/lib/chat/pending";
import { useChat } from "@/lib/chat/realtime-provider";
import { useJump, useOutbox } from "@/lib/chat/stores";
import { dayLabel } from "./format";
import { type DeliveryState, type DisplayMessage, MessageItem } from "./message-item";
import { useT } from "@/lib/i18n/client";

const GROUP_WINDOW_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 120;
const HIGHLIGHT_MS = 2_500;

export function MessageList({
  conversation,
  unreadAfterSeq,
  members,
  canModerate,
  canPin,
  onAtBottomChange,
  onOpenThread,
}: {
  conversation: ConversationSummaryDTO;
  /** Snapshot of my read position when the conversation was opened (for the "Unread messages" divider). */
  unreadAfterSeq: number;
  members: ShellMember[];
  canModerate: boolean;
  canPin: boolean;
  onAtBottomChange: (atBottom: boolean) => void;
  onOpenThread: (rootId: string) => void;
}) {
  const t = useT();
  const { myId, flushOutbox } = useChat();
  const { data, isLoading, isError, loadOlder, loadNewer, jumpTo, jumpToLatest, loadingOlder, loadingNewer } = useMessages(
    conversation.id,
  );
  const { data: convMembers } = useMembers(conversation.id);
  const { data: favorites } = useFavorites();
  const actions = useMessageActions();
  const outbox = useOutbox((s) => s.items);
  const jumpTarget = useJump((s) => (s.target?.conversationId === conversation.id ? s.target : null));
  const scroller = useRef<HTMLDivElement>(null);
  const topSentinel = useRef<HTMLDivElement>(null);
  const bottomSentinel = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [dividerAbove, setDividerAbove] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);

  const people = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  const favoriteIds = useMemo(() => new Set((favorites ?? []).map((f) => f.message.id)), [favorites]);
  const hasNewer = Boolean(data?.hasNewer);

  // Server messages plus my unsent ones (optimistic), without duplicates. Unsent thread replies show in the thread.
  const messages: DisplayMessage[] = useMemo(() => {
    const server = data?.messages ?? [];
    if (hasNewer) return server;
    const sentIds = new Set(server.filter((m) => m.senderId === myId).map((m) => m.clientMsgId));
    const pending = outbox
      .filter((o) => o.conversationId === conversation.id && o.senderId === myId && !o.parentId && !sentIds.has(o.clientMsgId))
      .map(pendingToDisplay);
    return [...server, ...pending];
  }, [data, outbox, conversation.id, myId, hasNewer]);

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
    if (jumpTarget) return; // the jump effect positions the list
    if (dividerRef.current) dividerRef.current.scrollIntoView({ block: "center" });
    else scrollToBottom();
  }, [data, jumpTarget]);

  // Keep the reading position when older messages are prepended.
  const firstId = messages[0]?.id;
  const prevScrollHeight = useRef(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevScrollHeight.current && el.scrollTop < 50) el.scrollTop += el.scrollHeight - prevScrollHeight.current;
    prevScrollHeight.current = 0;
  }, [firstId]);

  // Follow new messages when already at the bottom (or when I sent one), unless viewing an older window.
  const lastId = messages.at(-1)?.id;
  const lastIsMine = messages.at(-1)?.senderId === myId;
  useLayoutEffect(() => {
    if (!initialPositioned.current || hasNewer) return;
    if (atBottom.current || lastIsMine) scrollToBottom();
    else setShowJump(true);
  }, [lastId, lastIsMine, hasNewer]);

  // Jump to a message (search result, link, quote, pin): load a window around it, scroll there, flash it.
  useEffect(() => {
    if (!jumpTarget || !data) return;
    let cancelled = false;
    void (async () => {
      const ok = await jumpTo(jumpTarget.messageId);
      if (cancelled) return;
      useJump.getState().clear();
      if (!ok) {
        toast.error(t("That message is no longer available."));
        return;
      }
      requestAnimationFrame(() => {
        const el = scroller.current?.querySelector(`[data-message-id="${CSS.escape(jumpTarget.messageId)}"]`);
        if (!el) return;
        el.scrollIntoView({ block: "center" });
        setHighlight(jumpTarget.messageId);
      });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per jump request
  }, [jumpTarget?.at, Boolean(data)]);

  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(t);
  }, [highlight]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const bottom = !hasNewer && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (bottom !== atBottom.current) {
      atBottom.current = bottom;
      onAtBottomChange(bottom);
    }
    if (bottom) setShowJump(false);
    const d = dividerRef.current;
    setDividerAbove(Boolean(d && d.getBoundingClientRect().bottom < el.getBoundingClientRect().top));
  };

  // Infinite scroll in both directions.
  useEffect(() => {
    const root = scroller.current;
    const top = topSentinel.current;
    if (!root || !top || !data?.hasMore) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && initialPositioned.current) {
          prevScrollHeight.current = root.scrollHeight;
          void loadOlder();
        }
      },
      { root, rootMargin: "200px 0px 0px 0px" },
    );
    obs.observe(top);
    return () => obs.disconnect();
  }, [data?.hasMore, loadOlder]);

  useEffect(() => {
    const root = scroller.current;
    const bottom = bottomSentinel.current;
    if (!root || !bottom || !hasNewer) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && initialPositioned.current) void loadNewer();
      },
      { root, rootMargin: "0px 0px 200px 0px" },
    );
    obs.observe(bottom);
    return () => obs.disconnect();
  }, [hasNewer, loadNewer]);

  const onJump = useCallback((messageId: string) => useJump.getState().jump(conversation.id, messageId), [conversation.id]);
  const onMarkUnread = useCallback(
    (seq: number) =>
      actions.markUnread.mutate(
        { conversationId: conversation.id, seq },
        { onSuccess: () => toast.success(t("Marked as unread")), onError: (e) => toast.error(e.message) },
      ),
    [actions.markUnread, conversation.id, t],
  );
  const onRetry = useCallback(
    (cid: string) => {
      useOutbox.getState().update(cid, { status: "pending", error: undefined });
      flushOutbox();
    },
    [flushOutbox],
  );
  const onDiscard = useCallback((cid: string) => useOutbox.getState().remove(cid), []);

  if (isLoading)
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t("Loading messages…")}</div>;
  if (isError)
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-destructive">{t("Could not load messages.")}</div>
    );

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
          <p className="py-3 text-center text-xs text-muted-foreground">{loadingOlder ? t("Loading earlier messages…") : " "}</p>
        ) : (
          <p className="px-4 pt-6 pb-2 text-center text-sm text-muted-foreground">
            {t("This is the beginning of {name}.", { name: conversation.name })}
          </p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const showDivider = m.seq === firstUnreadSeq;
          const compact =
            !newDay &&
            !showDivider &&
            !m.pinned &&
            !m.forwardedFrom &&
            prev?.kind === "TEXT" &&
            m.kind === "TEXT" &&
            prev.senderId === m.senderId &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < GROUP_WINDOW_MS;
          const person = m.senderId ? people.get(m.senderId) : undefined;
          return (
            <Fragment key={m.id}>
              {newDay ? (
                <div
                  className="sticky top-0 z-[1] flex justify-center py-2"
                  role="separator"
                  aria-label={t(dayLabel(m.createdAt))}
                >
                  <span className="rounded-full border bg-background px-3 py-0.5 text-xs font-medium text-muted-foreground shadow-xs">
                    {t(dayLabel(m.createdAt))}
                  </span>
                </div>
              ) : null}
              {showDivider ? (
                <div
                  ref={dividerRef}
                  className="my-1 flex items-center gap-2 px-4"
                  role="separator"
                  aria-label={t("Unread messages")}
                >
                  <span className="h-px flex-1 bg-destructive/60" />
                  <span className="text-xs font-semibold text-destructive">{t("Unread messages")}</span>
                  <span className="h-px flex-1 bg-destructive/60" />
                </div>
              ) : null}
              <MessageItem
                m={m}
                senderName={person?.name ?? (m.senderId ? t("Former member") : "TeamHub")}
                senderImage={person?.image ?? null}
                compact={compact}
                mine={m.senderId === myId}
                delivery={deliveryOf(m)}
                canModerate={canModerate}
                canPin={canPin}
                readOnly={readOnly}
                favorited={favoriteIds.has(m.id)}
                highlighted={highlight === m.id}
                onOpenThread={onOpenThread}
                onJump={onJump}
                onMarkUnread={onMarkUnread}
                onRetry={onRetry}
                onDiscard={onDiscard}
              />
              {lastMine && m.id === lastMine.id && seenBy.length > 0 ? (
                <p className="px-4 ps-15 text-end text-[11px] text-muted-foreground" title={seenBy.map((s) => s.name).join(", ")}>
                  {t("Seen by {who}", {
                    who:
                      seenBy.length === others.length
                        ? t("everyone")
                        : seenBy.length <= 3
                          ? seenBy.map((s) => s.name.split(" ")[0]).join(", ")
                          : t("{n} people", { n: seenBy.length }),
                  })}
                </p>
              ) : null}
            </Fragment>
          );
        })}
        {hasNewer ? (
          <p className="py-3 text-center text-xs text-muted-foreground">{loadingNewer ? t("Loading newer messages…") : " "}</p>
        ) : null}
        <div ref={bottomSentinel} />
      </div>
      {hasNewer ? (
        <Button
          size="sm"
          className="absolute end-4 bottom-3 rounded-full shadow"
          onClick={async () => {
            await jumpToLatest();
            requestAnimationFrame(() => scrollToBottom());
          }}
        >
          <ArrowDownIcon /> {t("Jump to latest")}
        </Button>
      ) : showJump ? (
        <Button
          size="sm"
          className="absolute end-4 bottom-3 rounded-full shadow"
          onClick={() => {
            scrollToBottom(true);
            setShowJump(false);
          }}
        >
          <ArrowDownIcon /> {t("New messages")}
        </Button>
      ) : null}
    </div>
  );
}
