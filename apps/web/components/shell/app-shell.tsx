"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import type { Role } from "@teamhub/db";
import {
  BookUserIcon,
  CompassIcon,
  FolderIcon,
  HashIcon,
  HomeIcon,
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
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { BrowseChannelsDialog } from "@/components/chat/browse-channels-dialog";
import { ConversationList } from "@/components/chat/conversation-list";
import { NewChannelDialog } from "@/components/chat/new-channel-dialog";
import { FavoritesPanel, FilesPanel, SearchPanel } from "@/components/chat/side-panels";
import { StartChatDialog } from "@/components/chat/start-chat-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { MemberList } from "./directory-panel";
import { InviteDialog } from "./invite-dialog";
import type { ShellMember, ShellPermissions, ShellUser, ShellWorkspace } from "./types";
import { UserMenu } from "./user-menu";
import { WorkspaceRail } from "./workspace-rail";

type PanelId = "search" | "files" | "favorites" | "directory";

const TOOLS: { id: PanelId; label: string; icon: typeof SearchIcon; shortcut?: string }[] = [
  { id: "search", label: "Search", icon: SearchIcon, shortcut: "Ctrl Shift F" },
  { id: "files", label: "Files", icon: FolderIcon },
  { id: "favorites", label: "Favorites", icon: StarIcon },
  { id: "directory", label: "Directory", icon: BookUserIcon },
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
  children: ReactNode;
}) {
  const pathname = usePathname();
  // The mobile drawer is open only on the path where it was opened, so navigating closes it.
  const [navOpenAt, setNavOpenAt] = useState<string | null>(null);
  const navOpen = navOpenAt === pathname;
  const setNavOpen = (open: boolean) => setNavOpenAt(open ? pathname : null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [dialog, setDialog] = useState<"start" | "channel" | "browse" | null>(null);
  const dialogSetter = (id: "start" | "channel" | "browse") => (open: boolean) => setDialog(open ? id : null);
  const canCreateChannel = permissions.createPublicChannel || permissions.createPrivateChannel;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setDialog("start");
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setPanel("search");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const base = `/w/${current.slug}`;
  const currentConversationId = /\/c\/([0-9a-f-]{36})/.exec(pathname)?.[1] ?? null;
  const nav = [
    { href: base, label: "Home", icon: HomeIcon, exact: true },
    { href: `${base}/people`, label: "People", icon: UsersIcon },
    ...(permissions.manageMembers || permissions.invite
      ? [{ href: `${base}/admin/members`, label: "Members and invites", icon: ShieldIcon }]
      : []),
  ];

  return (
    <div className="flex h-dvh overflow-hidden">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-background focus:p-2"
      >
        Skip to content
      </a>

      {/* Mobile backdrop */}
      {navOpen ? (
        <div aria-hidden className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setNavOpen(false)} />
      ) : null}

      <div
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex transition-transform md:static md:translate-x-0",
          navOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <WorkspaceRail workspaces={workspaces} currentSlug={current.slug} canCreate={permissions.createWorkspace} />
        <aside aria-label="Sidebar" className="flex w-64 flex-col border-r bg-sidebar text-sidebar-foreground">
          <div className="flex items-center gap-2 border-b px-3 py-3">
            <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{current.name}</h1>
            <Button
              variant="ghost"
              size="icon-sm"
              className="md:hidden"
              aria-label="Close menu"
              onClick={() => setNavOpen(false)}
            >
              <XIcon />
            </Button>
          </div>
          <div className="grid gap-2 border-b p-3">
            <UserMenu
              user={user}
              slug={current.slug}
              roleLabel={roleLabel}
              showAdmin={permissions.manageMembers || permissions.invite}
            />
            {permissions.invite ? <InviteDialog slug={current.slug} workspaceName={current.name} roles={inviteRoles} /> : null}
            <div className="flex gap-1">
              <Button variant="outline" size="sm" className="flex-1 justify-start" onClick={() => setDialog("start")}>
                <SquarePenIcon /> Start a chat
                <kbd className="ml-auto rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground">Ctrl K</kbd>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon-sm" aria-label="New">
                    <PlusIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setDialog("start")}>
                    <SquarePenIcon /> New message
                  </DropdownMenuItem>
                  {canCreateChannel ? (
                    <DropdownMenuItem onSelect={() => setDialog("channel")}>
                      <HashIcon /> New channel
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => setDialog("browse")}>
                    <CompassIcon /> Browse channels
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <nav aria-label="Workspace" className="flex-1 overflow-y-auto p-2">
            <ul className="mb-3 grid gap-0.5">
              {nav.map((item) => {
                const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
                        active && "bg-accent font-medium text-accent-foreground",
                      )}
                    >
                      <item.icon className="size-4" aria-hidden /> {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <ConversationList initial={conversations} myName={user.name} />
          </nav>
        </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-2 py-2 md:hidden">
          <Button variant="ghost" size="icon-sm" aria-label="Open menu" onClick={() => setNavOpen(true)}>
            <MenuIcon />
          </Button>
          <span className="truncate text-sm font-semibold">{current.name}</span>
        </div>
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>

      {panel === "directory" ? (
        <aside
          aria-label="Directory"
          className="fixed inset-y-0 right-12 z-30 flex w-[min(22rem,calc(100vw-3rem))] flex-col gap-3 border-l bg-background p-4 shadow-lg lg:static lg:shadow-none"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Directory</h2>
            <Button variant="ghost" size="icon-sm" aria-label="Close directory" onClick={() => setPanel(null)}>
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

      <StartChatDialog members={members} open={dialog === "start"} onOpenChange={dialogSetter("start")} />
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

      <nav aria-label="Tools" className="flex w-12 shrink-0 flex-col items-center gap-1 border-l bg-sidebar py-3">
        {TOOLS.map((t) => (
          <Tooltip key={t.id} label={t.shortcut ? `${t.label} (${t.shortcut})` : t.label} side="left">
            <Button
              variant={panel === t.id ? "secondary" : "ghost"}
              size="icon"
              aria-label={t.label}
              aria-pressed={panel === t.id}
              onClick={() => setPanel((p) => (p === t.id ? null : t.id))}
            >
              <t.icon />
            </Button>
          </Tooltip>
        ))}
      </nav>
    </div>
  );
}
