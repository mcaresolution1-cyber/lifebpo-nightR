"use client";

import type { MessageDTO } from "@teamhub/core/realtime-types";
import {
  AlertCircleIcon,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  MailIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RotateCwIcon,
  Trash2Icon,
} from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { clockTime } from "./format";

export type DeliveryState = "sending" | "failed" | "sent" | "delivered" | "read";

export interface DisplayMessage extends MessageDTO {
  pending?: "sending" | "failed";
  error?: string;
}

const DELIVERY_ICON: Record<DeliveryState, { icon: typeof CheckIcon; label: string; className?: string }> = {
  sending: { icon: ClockIcon, label: "Sending" },
  failed: { icon: AlertCircleIcon, label: "Not sent", className: "text-destructive" },
  sent: { icon: CheckIcon, label: "Sent" },
  delivered: { icon: CheckCheckIcon, label: "Delivered" },
  read: { icon: CheckCheckIcon, label: "Read", className: "text-primary" },
};

export const MessageItem = memo(function MessageItem({
  m,
  senderName,
  senderImage,
  compact,
  mine,
  delivery,
  canModerate,
  readOnly,
  onEdit,
  onDelete,
  onMarkUnread,
  onRetry,
  onDiscard,
}: {
  m: DisplayMessage;
  senderName: string;
  senderImage: string | null;
  compact: boolean;
  mine: boolean;
  delivery?: DeliveryState;
  canModerate: boolean;
  readOnly: boolean;
  onEdit: (id: string, body: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  onMarkUnread: (seq: number) => void;
  onRetry: (clientMsgId: string) => void;
  onDiscard: (clientMsgId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.body);

  if (m.kind === "SYSTEM") {
    return (
      <div className="px-4 py-1 text-center text-xs text-muted-foreground" data-seq={m.seq}>
        {m.body} · {clockTime(m.createdAt)}
      </div>
    );
  }

  const deleted = m.deletedAt !== null;
  const canDelete = !m.pending && !deleted && !readOnly && (mine || canModerate);
  const canEdit = !m.pending && !deleted && !readOnly && mine;
  const D = delivery ? DELIVERY_ICON[delivery] : null;

  async function save() {
    const body = draft.trim();
    if (!body) return;
    try {
      await onEdit(m.id, body);
      setEditing(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not edit.");
    }
  }

  return (
    <div
      className={cn("group relative flex gap-3 px-4 hover:bg-muted/50", compact ? "py-0.5" : "pt-2 pb-0.5")}
      data-seq={m.pending ? undefined : m.seq}
      data-testid="message"
    >
      <div className="w-8 shrink-0">
        {compact ? (
          <span className="invisible block pt-1 text-[10px] text-muted-foreground group-hover:visible">
            {clockTime(m.createdAt)}
          </span>
        ) : (
          <UserAvatar name={senderName} image={senderImage} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {compact ? null : (
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold">{senderName}</span>
            <span className="text-xs text-muted-foreground">{clockTime(m.createdAt)}</span>
          </p>
        )}
        {editing ? (
          <div className="grid gap-2 py-1">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditing(false);
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void save();
                }
              }}
              aria-label="Edit message"
              autoFocus
              rows={Math.min(8, draft.split("\n").length + 1)}
              className="w-full resize-none rounded-md border bg-background p-2 text-sm"
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={save}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <span className="self-center text-xs text-muted-foreground">Enter to save · Esc to cancel</span>
            </div>
          </div>
        ) : deleted ? (
          <p className="text-sm text-muted-foreground italic">This message was deleted.</p>
        ) : (
          <p className={cn("text-sm break-words whitespace-pre-wrap", m.pending && "text-muted-foreground")}>
            {m.body}
            {m.editedAt ? <span className="ml-1 text-xs text-muted-foreground">(edited)</span> : null}
            {mine && D ? (
              <span className={cn("ml-1.5 inline-flex translate-y-0.5 text-muted-foreground", D.className)} title={D.label}>
                <D.icon className="size-3.5" aria-label={D.label} />
              </span>
            ) : null}
          </p>
        )}
        {m.pending === "failed" ? (
          <p className="flex items-center gap-2 text-xs text-destructive">
            {m.error ?? "Not sent."}
            <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => onRetry(m.clientMsgId)}>
              <RotateCwIcon className="size-3" /> Retry
            </button>
            <button type="button" className="underline" onClick={() => onDiscard(m.clientMsgId)}>
              Discard
            </button>
          </p>
        ) : null}
      </div>
      {!m.pending && !deleted && !editing ? (
        <div className="absolute top-0 right-3 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Message actions"
              className="rounded-md border bg-background p-1 shadow-sm hover:bg-accent"
            >
              <MoreHorizontalIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={async () => {
                  await navigator.clipboard.writeText(m.body);
                  toast.success("Copied");
                }}
              >
                <CopyIcon /> Copy text
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onMarkUnread(m.seq)}>
                <MailIcon /> Mark unread from here
              </DropdownMenuItem>
              {canEdit ? (
                <DropdownMenuItem
                  onSelect={() => {
                    setDraft(m.body);
                    setEditing(true);
                  }}
                >
                  <PencilIcon /> Edit
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={async () => {
                      if (
                        !window.confirm(
                          mine ? "Delete this message?" : "Delete this message for everyone? This is recorded in the audit log.",
                        )
                      )
                        return;
                      try {
                        await onDelete(m.id);
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : "Could not delete.");
                      }
                    }}
                  >
                    <Trash2Icon /> Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
    </div>
  );
});
