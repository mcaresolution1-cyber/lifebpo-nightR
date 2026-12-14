"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { BellOffIcon, EyeOffIcon, MoreHorizontalIcon, PinIcon, PinOffIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/chat/api-client";
import { useConversations } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useQueryClient } from "@tanstack/react-query";
import { COLOR_STYLE, conversationColor } from "@/lib/chat/appearance";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { ConversationAvatar } from "./conversation-avatar";
import { shortTime } from "./format";
import { isMuted, NotifyMenuItems } from "./notify-menu";
import { useT } from "@/lib/i18n/client";
import type { TFunction } from "@/lib/i18n/core";

function preview(c: ConversationSummaryDTO, myId: string, t: TFunction): string {
  const m = c.lastMessage;
  if (!m) return c.kind === "CHANNEL" ? (c.purpose ?? t("No messages yet")) : t("No messages yet");
  if (m.deleted) return t("Message deleted");
  const body = m.body.replace(/\s+/g, " ");
  if (m.system) return body;
  if (m.senderId === myId) return t("You: {text}", { text: body });
  if (c.kind === "DM" || !m.senderName) return body;
  return `${m.senderName.split(" ")[0]}: ${body}`;
}

function Row({ c, myId, myName, active }: { c: ConversationSummaryDTO; myId: string; myName: string; active: boolean }) {
  const t = useT();
  const { slug } = useChat();
  const qc = useQueryClient();
  const router = useRouter();
  const unread = c.unread > 0 && !active;
  const quiet = isMuted(c) || c.notifyLevel === "NONE";
  const color = conversationColor(c);
  const setPinned = async (pinned: boolean) => {
    try {
      await api(`/api/w/${slug}/conversations/${c.id}`, { method: "PATCH", body: { pinned } });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not update."));
    }
  };
  const hide = async () => {
    try {
      await api(`/api/w/${slug}/conversations/${c.id}/actions`, { method: "POST", body: { action: "hide" } });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      if (active) router.push(`/w/${slug}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not close the chat."));
    }
  };
  return (
    <li className="group relative">
      <Link
        href={`/w/${slug}/c/${c.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md py-1.5 pe-8 ps-2 hover:bg-accent",
          active && "bg-accent text-accent-foreground",
          (c.archived || quiet) && "opacity-60",
        )}
      >
        <ConversationAvatar c={c} myName={myName} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              dir="auto"
              className={cn(
                "min-w-0 flex-1 truncate text-start text-sm",
                unread && !quiet && "font-semibold",
                // Channels and groups: bold, in their own colour.
                color && cn("font-bold", COLOR_STYLE[color].text),
              )}
              data-color={color ?? undefined}
            >
              {c.name}
            </span>
            {quiet ? <BellOffIcon className="size-3 shrink-0 text-muted-foreground" aria-label={t("Muted")} /> : null}
            {c.lastMessageAt ? (
              <span className="shrink-0 text-[11px] text-muted-foreground">{t(shortTime(c.lastMessageAt))}</span>
            ) : null}
          </span>
          <span className="flex items-center gap-2">
            <span
              dir="auto"
              className={cn("min-w-0 flex-1 truncate text-start text-xs text-muted-foreground", unread && "text-foreground")}
            >
              {preview(c, myId, t)}
            </span>
            {unread ? (
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 text-[11px] leading-5 font-semibold",
                  quiet ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
                )}
                aria-label={t("{n} unread", { n: c.unread })}
              >
                {c.unread > 99 ? "99+" : c.unread}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("Options for {name}", { name: c.name })}
          className="absolute top-1/2 end-1 -translate-y-1/2 rounded p-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background focus-visible:opacity-100"
        >
          <MoreHorizontalIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={() => setPinned(!c.pinned)}>
            {c.pinned ? <PinOffIcon /> : <PinIcon />} {c.pinned ? t("Unpin") : t("Pin to top")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <NotifyMenuItems c={c} />
          {c.kind !== "CHANNEL" ? <DropdownMenuSeparator /> : null}
          {c.kind !== "CHANNEL" ? (
            <DropdownMenuItem onSelect={hide}>
              <EyeOffIcon /> {t("Close chat")}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function ConversationList({ initial, myName }: { initial: ConversationSummaryDTO[]; myName: string }) {
  const t = useT();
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
      {pinned.length ? section(t("Pinned"), pinned) : null}
      {section(t("Chats"), rest)}
      {data.length === 0 ? (
        <p className="px-2 py-3 text-sm text-muted-foreground">{t("No chats yet. Start one, or join a channel.")}</p>
      ) : null}
    </div>
  );
}
