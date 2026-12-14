"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { useQueryClient } from "@tanstack/react-query";
import { InfoIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/chat/api-client";
import { setMyReadSeq } from "@/lib/chat/cache";
import { useConversations, useConversationSummary, useMessages } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useJump } from "@/lib/chat/stores";
import { ActiveCallBanner, CallButtons } from "./call";
import { AddMembersDialog, ChannelInfo } from "./channel-info";
import { Composer } from "./composer";
import { COLOR_STYLE, conversationColor } from "@/lib/chat/appearance";
import { cn } from "@/lib/utils";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import { RoleTag } from "@/components/ui/status";
import { ConversationAvatar } from "./conversation-avatar";
import { StatusBadge } from "./custom-status";
import { MessageList } from "./message-list";
import { isMuted, NotifyIcon, NotifyMenuItems } from "./notify-menu";
import { AssistantButton } from "./assistant-button";
import { PinsButton } from "./pins-button";
import { PRESENCE_LABEL, usePresenceOf } from "./presence-dot";
import { ThreadPanel } from "./thread-panel";
import { TypingIndicator } from "./typing-indicator";
import { useT } from "@/lib/i18n/client";

function DmStatus({ userId }: { userId: string }) {
  const t = useT();
  const state = usePresenceOf(userId);
  return <span className="text-xs text-muted-foreground">{t(PRESENCE_LABEL[state])}</span>;
}

export function ConversationView({
  initial,
  members,
  myName,
  canAnnounce,
  canModerate,
  isWorkspaceManager,
  canAddToChannels,
}: {
  initial: ConversationSummaryDTO;
  members: ShellMember[];
  myName: string;
  canAnnounce: boolean;
  canModerate: boolean;
  isWorkspaceManager: boolean;
  /** May add people to public channels they are in (channel admins always can). */
  canAddToChannels: boolean;
}) {
  const t = useT();
  const { slug, socket } = useChat();
  const qc = useQueryClient();
  const { data: summary = initial } = useConversationSummary(initial.id, initial);
  const { data: list } = useConversations();
  const listed = list?.find((c) => c.id === initial.id);
  const c = {
    ...summary,
    ...(listed ? { lastSeq: listed.lastSeq, lastReadSeq: listed.lastReadSeq, unread: listed.unread } : {}),
  };
  const { data: messages } = useMessages(initial.id);
  const [infoOpen, setInfoOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [thread, setThread] = useState<{ rootId: string; highlight: string | null } | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  // Deep links: ?msg=<id> scrolls to a message; &thread=<rootId> opens its thread. The query is then cleared
  // so following the same link again works.
  const linkMsg = search.get("msg");
  const linkThread = search.get("thread");
  const linkKey = linkMsg || linkThread ? `${linkMsg}|${linkThread}` : null;
  const [handledLink, setHandledLink] = useState<string | null>(null);
  if (linkKey !== handledLink) {
    setHandledLink(linkKey);
    if (linkThread) setThread({ rootId: linkThread, highlight: linkMsg });
  }
  useEffect(() => {
    if (!linkMsg && !linkThread) return;
    if (linkMsg && !linkThread) useJump.getState().jump(initial.id, linkMsg);
    router.replace(pathname, { scroll: false });
  }, [linkMsg, linkThread, initial.id, router, pathname]);

  const openThread = useCallback((rootId: string) => {
    setInfoOpen(false);
    setThread({ rootId, highlight: null });
  }, []);
  // Read position when the conversation was opened, so the "Unread messages" divider stays put while reading.
  const [unreadAfter] = useState(initial.lastReadSeq);

  // ── mark as read while the conversation is visible and scrolled to the bottom ──
  const lastLoadedSeq = messages?.messages.at(-1)?.seq ?? 0;
  const readTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const markRead = useCallback(() => {
    if (document.visibilityState !== "visible" || !document.hasFocus() || !atBottom) return;
    if (lastLoadedSeq <= c.lastReadSeq) return;
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      setMyReadSeq(qc, slug, initial.id, lastLoadedSeq);
      if (socket?.connected) socket.emit("message:read", { conversationId: initial.id, seq: lastLoadedSeq });
      else
        void api(`/api/w/${slug}/conversations/${initial.id}/actions`, {
          method: "POST",
          body: { action: "read", seq: lastLoadedSeq },
        }).catch(() => {});
    }, 400);
  }, [atBottom, lastLoadedSeq, c.lastReadSeq, qc, slug, initial.id, socket]);

  useEffect(() => {
    markRead();
    window.addEventListener("focus", markRead);
    document.addEventListener("visibilitychange", markRead);
    return () => {
      window.removeEventListener("focus", markRead);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [markRead]);
  useEffect(() => () => clearTimeout(readTimer.current), []);

  const isChannel = c.kind === "CHANNEL";
  const headerColor = conversationColor(c);
  const canPost = !c.archived && (!c.isAnnouncement || c.myRole === "ADMIN" || canAnnounce);
  const canAdd =
    isChannel && !c.archived && (c.myRole === "ADMIN" || isWorkspaceManager || (c.visibility === "PUBLIC" && canAddToChannels));
  const dmPeer = c.kind === "DM" ? c.participants[0] : undefined;
  const peerRole = dmPeer ? members.find((m) => m.userId === dmPeer.id)?.role : undefined;
  const canPin = !isChannel || c.myRole === "ADMIN" || isWorkspaceManager;
  const disabledReason = c.archived
    ? t("This channel is archived. Messages are read-only.")
    : !canPost
      ? t("Only admins can post in this announcement channel.")
      : undefined;

  return (
    <div className="flex h-full min-h-0">
      <section className="flex min-w-0 flex-1 flex-col" aria-label={c.name}>
        <header className="flex items-center gap-3 border-b px-4 py-2.5">
          {isChannel ? (
            <span
              className="relative shrink-0"
              role="img"
              aria-label={c.visibility === "PRIVATE" ? t("Private channel") : t("Public channel")}
            >
              <ConversationAvatar c={c} myName={myName} className="size-8" />
            </span>
          ) : (
            <ConversationAvatar c={c} myName={myName} />
          )}
          <div className="min-w-0 flex-1">
            <h2 dir="auto" className={cn("truncate text-start font-bold", headerColor && COLOR_STYLE[headerColor].text)}>
              {c.name}
            </h2>
            <p className="flex items-center gap-2 truncate text-xs text-muted-foreground">
              {peerRole ? <RoleTag role={peerRole}>{t(ROLE_LABEL[peerRole])}</RoleTag> : null}
              {dmPeer ? <DmStatus userId={dmPeer.id} /> : null}
              {dmPeer ? <StatusBadge userId={dmPeer.id} withText /> : null}
              {c.kind === "CHANNEL" || c.kind === "GROUP" ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 hover:underline"
                  onClick={() => setInfoOpen(true)}
                >
                  <UsersIcon className="size-3" aria-hidden />{" "}
                  {c.memberCount === 1 ? t("1 member") : t("{n} members", { n: c.memberCount })}
                </button>
              ) : null}
              {c.purpose ? <span className="truncate">· {c.purpose}</span> : null}
              {c.archived ? <span className="font-medium text-warning">· {t("Archived")}</span> : null}
            </p>
          </div>
          <CallButtons c={c} />
          {canAdd ? (
            <Button variant="ghost" size="icon-sm" aria-label={t("Add people")} onClick={() => setAdding(true)}>
              <UserPlusIcon />
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={isMuted(c) ? t("Notifications (muted)") : t("Notifications")}
                className={isMuted(c) ? "text-muted-foreground" : undefined}
              >
                <NotifyIcon c={c} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <NotifyMenuItems c={c} />
            </DropdownMenuContent>
          </DropdownMenu>
          <AssistantButton conversationId={c.id} canDraft={canPost} canAddTodos={!c.archived} />
          <PinsButton conversationId={c.id} />
          <Button
            variant={infoOpen ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={t("Conversation details")}
            aria-pressed={infoOpen}
            onClick={() => {
              setThread(null);
              setInfoOpen((o) => !o);
            }}
          >
            <InfoIcon />
          </Button>
        </header>
        <ActiveCallBanner c={c} />
        <MessageList
          key={c.id}
          conversation={c}
          unreadAfterSeq={unreadAfter}
          members={members}
          canModerate={canModerate}
          canPin={canPin}
          onAtBottomChange={setAtBottom}
          onOpenThread={openThread}
        />
        <TypingIndicator conversationId={c.id} />
        <Composer
          conversationId={c.id}
          placeholder={
            c.kind === "SELF" ? t("Jot something down") : t("Message {name}", { name: isChannel ? `#${c.name}` : c.name })
          }
          disabledReason={disabledReason}
          allowSpecialMentions={isChannel}
        />
      </section>
      {thread ? (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30 lg:static lg:bg-transparent">
          <ThreadPanel
            key={thread.rootId}
            conversation={c}
            rootId={thread.rootId}
            members={members}
            canModerate={canModerate}
            canPin={canPin}
            disabledReason={disabledReason}
            highlightId={thread.highlight}
            onClose={() => setThread(null)}
          />
        </div>
      ) : infoOpen ? (
        <div className="fixed inset-0 z-30 flex justify-end bg-black/30 lg:static lg:bg-transparent">
          <ChannelInfo
            conversation={c}
            members={members}
            canAdd={canAdd}
            isWorkspaceManager={isWorkspaceManager}
            onClose={() => setInfoOpen(false)}
            onAddPeople={() => setAdding(true)}
          />
        </div>
      ) : null}
      <AddMembersDialog conversation={c} members={members} open={adding} onOpenChange={setAdding} />
    </div>
  );
}
