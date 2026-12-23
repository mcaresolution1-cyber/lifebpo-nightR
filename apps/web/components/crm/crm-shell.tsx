"use client";

import { CRM_ROLE_LABEL, type CrmRoleName } from "@teamhub/core/crm-types";
import { LockIcon, MessageSquareIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ConversationView } from "@/components/chat/conversation-view";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useConversations } from "@/lib/chat/hooks";
import { cn } from "@/lib/utils";

/** A partner agency's portal: its name and colour replace the company's CRM branding. */
export interface CrmPortal {
  name: string;
  color: string;
  manager: boolean;
}

export interface CrmShellProps {
  slug: string;
  role: CrmRoleName;
  idleMinutes: number;
  portal?: CrmPortal | null;
  chat: {
    members: ShellMember[];
    myName: string;
    canAnnounce: boolean;
    canModerate: boolean;
    isWorkspaceManager: boolean;
    canAddToChannels: boolean;
  };
  children: ReactNode;
}

export function crmTabs(slug: string, role: CrmRoleName, portal?: CrmPortal | null) {
  const base = `/w/${slug}/crm`;
  if (portal)
    return [
      { href: base, label: "Overview", exact: true },
      { href: `${base}/queue`, label: "My Queue" },
      ...(portal.manager ? [{ href: `${base}/agency`, label: "Agency leads" }] : []),
      { href: `${base}/closed`, label: "Closed Deals" },
    ];
  const admin = role === "ADMIN" || role === "SUPER_ADMIN";
  const reviewer = admin || role === "LEADER";
  return [
    { href: base, label: "Overview", exact: true },
    ...(role !== "WRITER" ? [{ href: `${base}/new`, label: "New application" }] : []),
    ...(reviewer ? [{ href: `${base}/applications`, label: "Applications" }] : []),
    ...(role === "WRITER" || reviewer ? [{ href: `${base}/queue`, label: "My Queue" }] : []),
    ...(role === "CLOSER" || role === "LEADER" ? [{ href: `${base}/mine`, label: "My Leads" }] : []),
    { href: `${base}/closed`, label: "Closed Deals" },
    { href: `${base}/leaderboard`, label: "Leaderboard" },
    ...(admin ? [{ href: `${base}/team`, label: "Team and Access" }] : []),
    ...(admin ? [{ href: `${base}/settings`, label: "Settings" }] : []),
  ];
}

/** CRM frame: tabs for the person's role, the idle lock, and chat docked beside the CRM. */
export function CrmShell({ slug, role, idleMinutes, portal, chat, children }: CrmShellProps) {
  const pathname = usePathname();
  const tabs = crmTabs(slug, role, portal);
  const [chatOpen, setChatOpen] = useState(false);
  const lastActive = useRef(0);
  const lastPing = useRef(0);

  // Idle lock: after `idleMinutes` without activity the page reloads into the PIN screen (the server enforces the
  // same limit on every request). While someone is active, a ping every 2 minutes keeps the CRM unlocked.
  useEffect(() => {
    lastActive.current = lastPing.current = Date.now();
    const mark = () => {
      lastActive.current = Date.now();
    };
    const events = ["keydown", "pointerdown", "pointermove", "scroll", "focus"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true, capture: true });
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastActive.current >= idleMinutes * 60_000) {
        window.location.reload();
        return;
      }
      if (lastActive.current > lastPing.current && now - lastPing.current > 120_000) {
        lastPing.current = now;
        api(`/api/w/${slug}/crm/ping`, { method: "POST" }).catch((e: Error) => {
          if (e.message === "CRM_LOCKED") window.location.reload();
        });
      }
    }, 15_000);
    return () => {
      window.clearInterval(timer);
      for (const e of events) window.removeEventListener(e, mark, { capture: true });
    };
  }, [slug, idleMinutes]);

  async function lockNow() {
    await api(`/api/w/${slug}/crm/lock`, { method: "POST" }).catch(() => {});
    window.location.reload();
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          className="flex items-center gap-3 border-b bg-slate-900 px-4 py-2 text-slate-50 sm:px-6"
          style={portal ? { backgroundColor: portal.color } : undefined}
        >
          <span className="text-sm font-semibold" data-testid="crm-brand">
            {portal ? `${portal.name} CRM` : "Closer CRM"}
          </span>
          <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", portal ? "bg-white/20" : "bg-emerald-600/90")}>
            {portal?.manager ? "Agency manager" : CRM_ROLE_LABEL[role]}
          </span>
          <div className="ms-auto flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="text-slate-100 hover:bg-white/10 hover:text-white"
              onClick={() => setChatOpen((o) => !o)}
              aria-pressed={chatOpen}
            >
              <MessageSquareIcon /> <span className="hidden sm:inline">Chat</span>
            </Button>
            <Button size="sm" variant="ghost" className="text-slate-100 hover:bg-white/10 hover:text-white" onClick={lockNow}>
              <LockIcon /> <span className="hidden sm:inline">Lock</span>
            </Button>
          </div>
        </div>
        <nav aria-label="CRM" className="flex gap-1 overflow-x-auto border-b bg-background px-2 [scrollbar-width:none] sm:px-4">
          {tabs.map((tab) => {
            const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors",
                  active
                    ? "border-emerald-600 text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto" id="crm-scroll">
          {children}
        </div>
      </div>
      {chatOpen ? <DockedChat chat={chat} onClose={() => setChatOpen(false)} /> : null}
    </div>
  );
}

/** Any conversation, docked beside the CRM so agents can keep chatting on a live call. */
function DockedChat({ chat, onClose }: { chat: CrmShellProps["chat"]; onClose: () => void }) {
  const { data: list = [] } = useConversations();
  const [id, setId] = useState<string | null>(null);
  const open = list.filter((c) => !c.archived);
  const current = open.find((c) => c.id === id) ?? null;
  return (
    <aside
      aria-label="Chat"
      className="fixed inset-0 z-40 flex flex-col border-s bg-background md:static md:z-auto md:w-[380px] md:shrink-0 xl:w-[440px]"
    >
      <div className="flex items-center gap-2 border-b p-2">
        <NativeSelect
          aria-label="Conversation"
          value={id ?? ""}
          onChange={(e) => setId(e.target.value || null)}
          className="h-8 flex-1"
        >
          <option value="">Choose a conversation…</option>
          {open.map((c) => (
            <option key={c.id} value={c.id}>
              {c.kind === "CHANNEL" ? `# ${c.name}` : c.name}
              {c.unread ? ` (${c.unread})` : ""}
            </option>
          ))}
        </NativeSelect>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close chat">
          <XIcon />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {current ? (
          <ConversationView key={current.id} initial={current} {...chat} />
        ) : (
          <p className="p-4 text-sm text-muted-foreground">Pick a conversation to keep chatting while you work in the CRM.</p>
        )}
      </div>
    </aside>
  );
}
