"use client";

import type { MessageDTO } from "@teamhub/core/realtime-types";
import {
  ActivityIcon,
  AlarmClockIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChartBarIcon,
  CircleCheckIcon,
  InfoIcon,
  ListTodoIcon,
  LogInIcon,
  LogOutIcon,
  type LucideIcon,
  NotebookPenIcon,
  PaletteIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  ShapesIcon,
  SparklesIcon,
  UserMinusIcon,
  UserPlusIcon,
} from "lucide-react";
import { ICON_STYLE } from "@/lib/chat/appearance";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { clockTime } from "./format";
import { messageHref } from "./links";

type Kind = "people" | "channel" | "work" | "warn";

const STAMP: Record<string, { icon: LucideIcon; kind: Kind }> = {
  created: { icon: SparklesIcon, kind: "channel" },
  joined: { icon: LogInIcon, kind: "people" },
  added: { icon: UserPlusIcon, kind: "people" },
  removed: { icon: UserMinusIcon, kind: "warn" },
  left: { icon: LogOutIcon, kind: "people" },
  renamed: { icon: PencilIcon, kind: "channel" },
  purpose: { icon: InfoIcon, kind: "channel" },
  icon: { icon: ShapesIcon, kind: "channel" },
  color: { icon: PaletteIcon, kind: "channel" },
  archived: { icon: ArchiveIcon, kind: "warn" },
  unarchived: { icon: ArchiveRestoreIcon, kind: "channel" },
  admin_added: { icon: ShieldCheckIcon, kind: "people" },
  admin_removed: { icon: ShieldOffIcon, kind: "warn" },
  pinned: { icon: PinIcon, kind: "work" },
  unpinned: { icon: PinOffIcon, kind: "work" },
  poll_closed: { icon: ChartBarIcon, kind: "work" },
  todo_added: { icon: ListTodoIcon, kind: "work" },
  todo_done: { icon: CircleCheckIcon, kind: "work" },
  todo_reopened: { icon: RotateCcwIcon, kind: "work" },
  note_created: { icon: NotebookPenIcon, kind: "work" },
  reminder_set: { icon: AlarmClockIcon, kind: "work" },
};

const TILE: Record<Kind, string> = {
  people: "bg-info/15 text-info",
  channel: "bg-highlight/15 text-highlight",
  work: "bg-primary/15 text-primary",
  warn: "bg-warning/18 text-warning",
};

function when(iso: string) {
  return new Date(iso).toLocaleString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A stamp in the timeline for something someone did ("Ali pinned a message"), with its icon and time. */
export function ActivityStamp({ m }: { m: MessageDTO }) {
  const t = useT();
  const { slug } = useChat();
  const meta = (m.meta ?? {}) as { type?: string; at?: string; messageId?: string; icon?: string | null };
  const s = STAMP[meta.type ?? ""] ?? { icon: ActivityIcon, kind: "channel" as const };
  // An icon change shows the icon that was chosen.
  const Icon = (meta.type === "icon" && meta.icon ? ICON_STYLE[meta.icon]?.icon : undefined) ?? s.icon;
  const full = new Date(m.createdAt).toLocaleString([], { dateStyle: "full", timeStyle: "short" });
  return (
    <div
      className="flex justify-center px-4 py-1"
      data-seq={m.seq}
      data-message-id={m.id}
      data-testid="activity-stamp"
      data-type={meta.type}
    >
      <div className="inline-flex max-w-full items-center gap-2 rounded-full border bg-muted/40 py-0.5 ps-0.5 pe-3 text-xs text-muted-foreground">
        <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", TILE[s.kind])} aria-hidden>
          <Icon className="size-3" strokeWidth={2.5} />
        </span>
        <span dir="auto" className="min-w-0 truncate text-foreground/80">
          {m.body}
          {meta.type === "reminder_set" && meta.at ? <> {t("Due {time}", { time: when(meta.at) })}</> : null}
        </span>
        {meta.messageId && (meta.type === "pinned" || meta.type === "reminder_set") ? (
          <a
            className="shrink-0 font-medium text-primary hover:underline"
            href={messageHref(slug, { id: meta.messageId, conversationId: m.conversationId, parentId: null })}
          >
            {t("View message")}
          </a>
        ) : null}
        <time dateTime={m.createdAt} title={full} className="shrink-0 tabular-nums">
          {clockTime(m.createdAt)}
        </time>
      </div>
    </div>
  );
}
