"use client";

import { NotificationsPrompt } from "./notifications-prompt";
import { CheckInBar } from "./shift-gate";
import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import type { Role } from "@teamhub/db";
import {
  BellRingIcon,
  BookUserIcon,
  ListTodoIcon,
  NotebookPenIcon,
  CompassIcon,
  FolderIcon,
  HashIcon,
  ClockIcon,
  HomeIcon,
  TrophyIcon,
  ClipboardCheckIcon,
  BriefcaseIcon,
  MenuIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  SquarePenIcon,
  StarIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CallWindow, IncomingCall } from "@/components/chat/call";
import { BrowseChannelsDialog } from "@/components/chat/browse-channels-dialog";
import { ConversationList } from "@/components/chat/conversation-list";
import { NewChannelDialog } from "@/components/chat/new-channel-dialog";
import { NotesPanel } from "@/components/chat/notes";
import { RemindersPanel } from "@/components/chat/reminders";
import { FavoritesPanel, FilesPanel, SearchPanel } from "@/components/chat/side-panels";
import { TodosPanel } from "@/components/chat/todos";
import { MonitoringBar } from "@/components/ops/monitoring";
import { StartChatDialog } from "@/components/chat/start-chat-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useConversations } from "@/lib/chat/hooks";
import { serviceWorker } from "@/lib/notify/push";
import { useCustomStatus } from "@/lib/notify/status";
import { cn, initials } from "@/lib/utils";
import { MemberList } from "./directory-panel";
import { InviteDialog } from "./invite-dialog";
import { isTyping, ShortcutsDialog, useShortcutsHelp } from "./shortcuts";
import type { ShellMember, ShellPermissions, ShellUser, ShellWorkspace } from "./types";
import { UserMenu } from "./user-menu";
import { WorkspaceRail } from "./workspace-rail";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";

type PanelId = "search" | "files" | "favorites" | "directory" | "todos" | "notes" | "reminders";

const TOOLS: { id: PanelId; label: string; icon: typeof SearchIcon; shortcut?: string }[] = [
  { id: "search", label: msg("Search"), icon: SearchIcon, shortcut: "Ctrl Shift F" },
  { id: "files", label: msg("Files"), icon: FolderIcon },
  { id: "todos", label: msg("To-dos"), icon: ListTodoIcon },
  { id: "notes", label: msg("Notes"), icon: NotebookPenIcon },
  { id: "reminders", label: msg("Reminders"), icon: BellRingIcon },
  { id: "favorites", label: msg("Favorites"), icon: StarIcon },
  { id: "directory", label: msg("Directory"), icon: BookUserIcon },
];

export function AppShell({
  workspaces,
  current,
  user,
  roleLabel,
  members,
  permissions,
  inviteRoles,
  conversations,
  timeZone,
  portal,
  children,
}: {
  workspaces: ShellWorkspace[];
  current: ShellWorkspace;
  user: ShellUser;
  roleLabel: string;
  members: ShellMember[];
  permissions: ShellPermissions;
  inviteRoles: { value: Role; label: string }[];
  conversations: ConversationSummaryDTO[];
  /** The workspace's time zone (shift times are shown in it). */
  timeZone: string;
  /** A partner agency's portal: its name and colour, and only the CRM and the chats its people are in. */
  portal?: { name: string; color: string } | null;
  children: ReactNode;
}) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const { data: liveConversations = conversations } = useConversations(conversations);
  // The mobile drawer is open only on the path where it was opened, so navigating closes it.
  const [navOpenAt, setNavOpenAt] = useState<string | null>(null);
  const navOpen = navOpenAt === pathname;
  const setNavOpen = (open: boolean) => setNavOpenAt(open ? pathname : null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  // Links from notifications: ?todo=<id> opens the to-do list, ?panel=<id> any tool.
  const searchParams = useSearchParams();
  const linkedPanel = searchParams.get("todo") ? "todos" : searchParams.get("panel");
  const [openedLink, setOpenedLink] = useState<string | null>(null);
  if (linkedPanel && TOOLS.some((x) => x.id === linkedPanel) && openedLink !== searchParams.toString()) {
    setOpenedLink(searchParams.toString());
    setPanel(linkedPanel as PanelId);
  }
  const [dialog, setDialog] = useState<"start" | "channel" | "browse" | null>(null);
  const dialogSetter = (id: "start" | "channel" | "browse") => (open: boolean) => setDialog(open ? id : null);
  const canCreateChannel = permissions.createPublicChannel || permissions.createPrivateChannel;

  useEffect(() => {
    useCustomStatus.getState().merge(Object.fromEntries(members.map((m) => [m.userId, m.customStatus])));
  }, [members]);

  // Installable app and background push: register the service worker once per page load.
  useEffect(() => {
    void serviceWorker().catch(() => {});
  }, []);

  // Sidebar order (pinned first), for moving between chats with the keyboard.
  const ordered = [...liveConversations.filter((c) => c.pinned), ...liveConversations.filter((c) => !c.pinned)];
  const currentId = /\/c\/([0-9a-f-]{36})/.exec(pathname)?.[1] ?? null;
  const go = (step: 1 | -1, unreadOnly: boolean) => {
    if (!ordered.length) return;
    const from = ordered.findIndex((c) => c.id === currentId);
    for (let i = 1; i <= ordered.length; i++) {
      const c = ordered[(((from + step * i) % ordered.length) + ordered.length) % ordered.length]!;
      if (c.id === currentId) continue;
      if (!unreadOnly || c.unread > 0) return router.push(`/w/${current.slug}/c/${c.id}`);
    }
  };
  const goRef = useRef(go);
  useLayoutEffect(() => {
    goRef.current = go;
  });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && !e.altKey && !e.shiftKey && key === "k") {
        e.preventDefault();
        setDialog("start");
      } else if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        setPanel("search");
      } else if ((mod && key === "/") || (e.key === "?" && !mod && !e.altKey && !isTyping(e.target))) {
        e.preventDefault();
        useShortcutsHelp.getState().setOpen(true);
      } else if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        goRef.current(e.key === "ArrowDown" ? 1 : -1, e.shiftKey);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const base = `/w/${current.slug}`;
  const currentConversationId = /\/c\/([0-9a-f-]{36})/.exec(pathname)?.[1] ?? null;
  const title = portal?.name ?? current.name;
  const nav = portal
    ? [{ href: `${base}/crm`, label: `${portal.name} CRM`, icon: BriefcaseIcon }]
    : [
        { href: base, label: t("Home"), icon: HomeIcon, exact: true },
        { href: `${base}/people`, label: t("People"), icon: UsersIcon },
        ...(permissions.attendance ? [{ href: `${base}/attendance`, label: t("Attendance"), icon: ClockIcon }] : []),
        ...(permissions.leaderboard ? [{ href: `${base}/leaderboard`, label: t("Leaderboard"), icon: TrophyIcon }] : []),
        ...(permissions.workflows ? [{ href: `${base}/workflows`, label: t("Workflows"), icon: ClipboardCheckIcon }] : []),
        ...(permissions.crm ? [{ href: `${base}/crm`, label: "Closer CRM", icon: BriefcaseIcon }] : []),
        ...(permissions.adminHref ? [{ href: `${base}/admin`, label: t("Admin console"), icon: ShieldIcon }] : []),
      ];

  return (
    <div
      className="flex h-dvh overflow-hidden"
      data-portal={portal ? "agency" : undefined}
      // The agency's colour becomes the accent colour everywhere in its portal.
      style={
        portal
          ? ({ "--primary": portal.color, "--ring": portal.color, "--primary-foreground": "#ffffff" } as CSSProperties)
          : undefined
      }
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-background focus:p-2"
      >
        {t("Skip to content")}
      </a>

      {/* Mobile backdrop */}
      {navOpen ? (
        <div aria-hidden className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setNavOpen(false)} />
      ) : null}

      <div
        className={cn(
          "fixed inset-y-0 start-0 z-40 flex transition-transform md:static",
          // Off-screen on small screens until opened; toward the start edge in either reading direction.
          !navOpen && "max-md:-translate-x-full max-md:rtl:translate-x-full",
        )}
      >
        {portal ? null : (
          <WorkspaceRail workspaces={workspaces} currentSlug={current.slug} canCreate={permissions.createWorkspace} />
        )}
        <aside aria-label={t("Sidebar")} className="flex w-64 flex-col border-e bg-sidebar text-sidebar-foreground">
          <div className="flex items-center gap-2 border-b px-3 py-3">
            {portal ? (
              <span
                aria-hidden
                className="flex size-7 shrink-0 items-center justify-center rounded-md text-xs font-bold text-white"
                style={{ backgroundColor: portal.color }}
              >
                {initials(portal.name)}
              </span>
            ) : null}
            <h1 className="min-w-0 flex-1 truncate text-base font-semibold" data-testid="workspace-title">
              {title}
            </h1>
            <Button
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              aria-label={t("Close menu")}
              onClick={() => setNavOpen(false)}
            >
              <XIcon />
            </Button>
          </div>
          <div className="grid gap-2 border-b p-3">
            <UserMenu user={user} slug={current.slug} roleLabel={roleLabel} adminHref={permissions.adminHref} />
            {permissions.invite ? <InviteDialog slug={current.slug} workspaceName={current.name} roles={inviteRoles} /> : null}
            <div className={cn("flex gap-1", portal && "hidden")}>
              <Button variant="outline" size="sm" className="flex-1 justify-start" onClick={() => setDialog("start")}>
                <SquarePenIcon /> {t("Start a chat")}
                <kbd className="ms-auto rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground">Ctrl K</kbd>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon-sm" aria-label={t("New")}>
                    <PlusIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog("start")}>
                    <SquarePenIcon /> {t("New message")}
                  </DropdownMenuItem>
                  {canCreateChannel ? (
                    <DropdownMenuItem onSelect={() => setDialog("channel")}>
                      <HashIcon /> {t("New channel")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setDialog("browse")}>
                    <CompassIcon /> {t("Browse channels")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <nav aria-label={t("Workspace")} className="flex-1 overflow-y-auto p-2">
            <ul className="mb-3 grid gap-0.5">
              {nav.map((item) => {
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                        active &&
                          "bg-primary/10 font-semibold text-foreground before:absolute before:inset-y-1.5 before:-start-2 before:w-[3px] before:rounded-e-full before:bg-primary hover:bg-primary/10",
                      )}
                    >
                      <item.icon className={cn("size-4", active && "text-primary")} aria-hidden /> {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {/* In an agency's portal, chats show only once its people are in one (they cannot start them). */}
            {portal && conversations.length === 0 ? null : <ConversationList initial={conversations} myName={user.name} />}
          </nav>
        </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-2 py-2 md:hidden">
          <Button variant="ghost" size="icon-sm" aria-label={t("Open menu")} onClick={() => setNavOpen(true)}>
            <MenuIcon />
          </Button>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
          {/* The tools rail lives here on phones so the page keeps its full width. */}
          <div className="flex shrink-0 items-center" role="group" aria-label={t("Tools")}>
            {TOOLS.map((tool) => (
              <Button
                key={tool.id}
                variant={panel === tool.id ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={t(tool.label)}
                aria-pressed={panel === tool.id}
                onClick={() => setPanel((p) => (p === tool.id ? null : tool.id))}
              >
                <tool.icon />
              </Button>
            ))}
          </div>
        </div>
        <MonitoringBar slug={current.slug} />
        <CheckInBar slug={current.slug} timeZone={timeZone} />
        <NotificationsPrompt slug={current.slug} />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>

      {panel === "directory" ? (
        <aside
          aria-label={t("Directory")}
          className="fixed inset-y-0 end-0 z-40 flex w-full flex-col gap-3 border-s bg-background p-4 md:end-12 md:z-30 md:w-[min(22rem,calc(100vw-3rem))] md:shadow-lg lg:static lg:shadow-none"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("Directory")}</h2>
            <Button variant="ghost" size="icon-sm" aria-label={t("Close directory")} onClick={() => setPanel(null)}>
              <XIcon />
            </Button>
          </div>
          <MemberList members={members} autoFocus />
        </aside>
      ) : null}
      {panel === "search" ? (
        <SearchPanel members={members} currentConversationId={currentConversationId} onClose={() => setPanel(null)} />
      ) : null}
      {panel === "files" ? (
        <FilesPanel
          key={currentConversationId ?? "all"}
          currentConversationId={currentConversationId}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "favorites" ? <FavoritesPanel onClose={() => setPanel(null)} /> : null}
      {panel === "todos" ? (
        <TodosPanel
          key={currentConversationId ?? "mine"}
          currentConversationId={currentConversationId}
          initialScope={searchParams.get("todo") && !currentConversationId ? "mine" : undefined}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "notes" ? (
        <NotesPanel key={currentConversationId ?? "none"} conversationId={currentConversationId} onClose={() => setPanel(null)} />
      ) : null}
      {panel === "reminders" ? (
        <RemindersPanel currentConversationId={currentConversationId} onClose={() => setPanel(null)} />
      ) : null}

      <StartChatDialog
        members={members}
        canStartGroup={permissions.startGroup}
        open={dialog === "start"}
        onOpenChange={dialogSetter("start")}
      />
      {canCreateChannel ? (
        <NewChannelDialog
          members={members}
          permissions={{
            createPublic: permissions.createPublicChannel,
            createPrivate: permissions.createPrivateChannel,
            announcement: permissions.postAnnouncements,
          }}
          open={dialog === "channel"}
          onOpenChange={dialogSetter("channel")}
        />
      ) : null}
      <BrowseChannelsDialog open={dialog === "browse"} onOpenChange={dialogSetter("browse")} />
      <ShortcutsDialog />
      <IncomingCall />
      <CallWindow />

      <nav aria-label={t("Tools")} className="hidden w-12 shrink-0 md:flex flex-col items-center gap-1 border-s bg-sidebar py-3">
        {TOOLS.map((tool) => (
          <Tooltip key={tool.id} label={tool.shortcut ? `${t(tool.label)} (${tool.shortcut})` : t(tool.label)} side="left">
            <Button
              variant={panel === tool.id ? "secondary" : "ghost"}
              size="icon"
              aria-label={t(tool.label)}
              aria-pressed={panel === tool.id}
              onClick={() => setPanel((p) => (p === tool.id ? null : tool.id))}
            >
              <tool.icon />
            </Button>
          </Tooltip>
        ))}
      </nav>
    </div>
  );
}
