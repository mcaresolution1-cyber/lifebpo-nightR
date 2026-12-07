"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { EyeOffIcon, MoreHorizontalIcon, PinIcon, PinOffIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/lib/chat/api-client";
import { useConversations } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useQueryClient } from "@tanstack/react-query";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { ConversationAvatar } from "./conversation-avatar";
import { shortTime } from "./format";

function preview(c: ConversationSummaryDTO, myId: string): string {
  const m = c.lastMessage;
  if (!m) return c.kind === "CHANNEL" ? (c.purpose ?? "No messages yet") : "No messages yet";
  if (m.deleted) return "Message deleted";
  const body = m.body.replace(/\s+/g, " ");
  if (m.senderId === myId) return `You: ${body}`;
  if (c.kind === "DM" || !m.senderName) return body;
  return `${m.senderName.split(" ")[0]}: ${body}`;
}

function Row({ c, myId, myName, active }: { c: ConversationSummaryDTO; myId: string; myName: string; active: boolean }) {
  const { slug } = useChat();
  const qc = useQueryClient();
  const router = useRouter();
  const unread = c.unread > 0 && !active;
  const setPinned = async (pinned: boolean) => {
    try {
      await api(`/api/w/${slug}/conversations/${c.id}`, { method: "PATCH", body: { pinned } });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update.");
    }
  };
  const hide = async () => {
    try {
      await api(`/api/w/${slug}/conversations/${c.id}/actions`, { method: "POST", body: { action: "hide" } });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      if (active) router.push(`/w/${slug}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not close the chat.");
    }
  };
  return (
    <li className="group relative">
      <Link
        href={`/w/${slug}/c/${c.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md py-1.5 pr-8 pl-2 hover:bg-accent",
          active && "bg-accent text-accent-foreground",
          c.archived && "opacity-60",
        )}
      >
        <ConversationAvatar c={c} myName={myName} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm", unread && "font-semibold")}>{c.name}</span>
            {c.lastMessageAt ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">{shortTime(c.lastMessageAt)}</span>
            ) : null}
          </span>
          <span className="flex items-center gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-xs text-muted-foreground", unread && "text-foreground")}>
              {preview(c, myId)}
            </span>
            {unread ? (
              <span
                className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-primary-foreground"
                aria-label={`${c.unread} unread`}
              >
                {c.unread > 99 ? "99+" : c.unread}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Options for ${c.name}`}
          className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background focus-visible:opacity-100"
        >
          <MoreHorizontalIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setPinned(!c.pinned)}>
            {c.pinned ? <PinOffIcon /> : <PinIcon />} {c.pinned ? "Unpin" : "Pin to top"}
          </DropdownMenuItem>
          {c.kind !== "CHANNEL" ? (
            <DropdownMenuItem onSelect={hide}>
              <EyeOffIcon /> Close chat
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function ConversationList({ initial, myName }: { initial: ConversationSummaryDTO[]; myName: string }) {
  const { myId } = useChat();
  const pathname = usePathname();
  const { data = initial } = useConversations(initial);
  const activeId = /\/c\/([0-9a-f-]{36})/.exec(pathname)?.[1];
  const pinned = data.filter((c) => c.pinned);
  const rest = data.filter((c) => !c.pinned);

  const section = (title: string, list: ConversationSummaryDTO[]) => (
    <section aria-label={title} className="grid grid-cols-1 gap-0.5">
      <h2 className="px-2 pt-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h2>
      <ul className="grid grid-cols-1 gap-0.5">
        {list.map((c) => (
          <Row key={c.id} c={c} myId={myId} myName={myName} active={c.id === activeId} />
        ))}
      </ul>
    </section>
  );

  return (
    <div>
      {pinned.length ? section("Pinned", pinned) : null}
      {section("Chats", rest)}
      {data.length === 0 ? (
        <p className="px-2 py-3 text-sm text-muted-foreground">No chats yet. Start one, or join a channel.</p>
      ) : null}
    </div>
  );
}
