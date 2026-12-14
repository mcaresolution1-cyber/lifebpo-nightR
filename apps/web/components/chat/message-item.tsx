"use client";

import { plainTextToDoc, type RichDoc } from "@teamhub/core/content";
import type { MessageDTO, ReactionDTO } from "@teamhub/core/realtime-types";
import {
  AlarmClockIcon,
  AlertCircleIcon,
  ListTodoIcon,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  ForwardIcon,
  LinkIcon,
  MailIcon,
  MessageSquareReplyIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  QuoteIcon,
  RotateCwIcon,
  StarIcon,
  StarOffIcon,
  Trash2Icon,
} from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import type { Role } from "@teamhub/db";
import { UserAvatar } from "@/components/ui/avatar";
import { RoleMark, RoleTag } from "@/components/ui/status";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMessageActions, useRestrictions } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { typingKey, useComposerFocus, useQuote } from "@/lib/chat/stores";
import { cn } from "@/lib/utils";
import { AttachmentList } from "./attachments";
import { CallCard } from "./call";
import { EmojiPicker, QUICK_REACTIONS } from "./emoji-picker";
import { clockTime, shortTime } from "./format";
import { ForwardDialog } from "./forward-dialog";
import { messageHref } from "./links";
import { MessageEditor } from "./message-editor";
import { PollCard } from "./poll";
import { ReminderDialog, RemindAboutMessageItems } from "./reminders";
import { TodoDialog } from "./todos";
import { RichText } from "./rich-text";
import { StatusBadge } from "./custom-status";
import { useT } from "@/lib/i18n/client";
import type { TFunction } from "@/lib/i18n/core";
import { msg } from "@/lib/i18n/core";

export type DeliveryState = "sending" | "failed" | "sent" | "delivered" | "read";

export interface DisplayMessage extends MessageDTO {
  pending?: "sending" | "failed";
  error?: string;
}

const DELIVERY_ICON: Record<DeliveryState, { icon: typeof CheckIcon; label: string; className?: string }> = {
  sending: { icon: ClockIcon, label: msg("Sending"), className: "animate-pulse text-muted-foreground/70" },
  failed: { icon: AlertCircleIcon, label: msg("Not sent"), className: "text-destructive" },
  // Grey single tick → grey double tick → blue double tick, a little heavier once read.
  sent: { icon: CheckIcon, label: msg("Sent"), className: "text-muted-foreground/70" },
  delivered: { icon: CheckCheckIcon, label: msg("Delivered"), className: "text-muted-foreground" },
  read: { icon: CheckCheckIcon, label: msg("Read"), className: "text-sky-500 dark:text-sky-400 [&>svg]:stroke-[2.75]" },
};

function whoReacted(r: ReactionDTO, myId: string, names: Record<string, string>, t: TFunction): string {
  const list = r.userIds.map((id) => (id === myId ? t("You") : (names[id] ?? t("Someone"))));
  const shown = list.slice(0, 10).join(", ");
  const who = list.length > 10 ? t("{names} and {n} more", { names: shown, n: list.length - 10 }) : shown;
  return t("{who} reacted with {emoji}", { who, emoji: r.emoji });
}

export function Reactions({ m, disabled }: { m: MessageDTO; disabled: boolean }) {
  const t = useT();
  const { myId, names } = useChat();
  const { react } = useMessageActions();
  if (!m.reactions.length) return null;
  const toggle = (emoji: string, on: boolean) =>
    react.mutate({ id: m.id, emoji, on }, { onError: (e) => toast.error(e.message) });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1" aria-label={t("Reactions")}>
      {m.reactions.map((r) => {
        const mine = r.userIds.includes(myId);
        const label = whoReacted(r, myId, names, t);
        return (
          <button
            key={r.emoji}
            type="button"
            disabled={disabled}
            title={label}
            aria-label={label}
            aria-pressed={mine}
            onClick={() => toggle(r.emoji, !mine)}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
              mine ? "border-primary/50 bg-primary/10 text-primary" : "bg-muted/40 hover:bg-muted",
            )}
            data-testid="reaction"
          >
            <span className="text-sm leading-none">{r.emoji}</span>
            <span className="font-medium tabular-nums">{r.userIds.length}</span>
          </button>
        );
      })}
      {disabled ? null : (
        <EmojiPicker
          align="start"
          label={t("Add reaction")}
          onPick={(e) => toggle(e, true)}
          className="h-6 rounded-full border px-1.5 py-0"
        />
      )}
    </div>
  );
}

function Quoted({ m, onJump }: { m: MessageDTO; onJump: (id: string) => void }) {
  const t = useT();
  const { names } = useChat();
  const q = m.quoted;
  if (!q) return null;
  return (
    <button
      type="button"
      className="mb-1 block w-full max-w-xl rounded-md border-s-4 border-primary/40 bg-muted/50 px-2 py-1 text-start text-xs enabled:hover:bg-muted"
      onClick={() => !q.deleted && onJump(q.id)}
      disabled={q.deleted}
      data-testid="quoted"
    >
      {q.deleted ? (
        <span className="text-muted-foreground italic">{t("The quoted message was deleted.")}</span>
      ) : (
        <>
          <span className="font-medium">{q.senderId ? (names[q.senderId] ?? t("Former member")) : "TeamHub"}</span>
          <span className="line-clamp-2 text-muted-foreground">{q.body}</span>
        </>
      )}
    </button>
  );
}

export const MessageItem = memo(function MessageItem({
  m,
  senderName,
  senderImage,
  senderRole,
  compact,
  mine,
  delivery,
  canModerate,
  canPin,
  readOnly,
  favorited,
  inThread,
  highlighted,
  onOpenThread,
  onJump,
  onMarkUnread,
  onRetry,
  onDiscard,
}: {
  m: DisplayMessage;
  senderName: string;
  senderImage: string | null;
  /** The sender's workspace role, shown as the same icon and colour used across TeamHub. */
  senderRole?: Role;
  compact: boolean;
  mine: boolean;
  delivery?: DeliveryState;
  canModerate: boolean;
  canPin: boolean;
  readOnly: boolean;
  favorited: boolean;
  /** Shown inside the thread panel: no "reply in thread" or thread summary. */
  inThread?: boolean;
  highlighted?: boolean;
  onOpenThread?: (rootId: string) => void;
  onJump: (messageId: string) => void;
  onMarkUnread?: (seq: number) => void;
  onRetry: (clientMsgId: string) => void;
  onDiscard: (clientMsgId: string) => void;
}) {
  const t = useT();
  const { myId, names, slug, botIds } = useChat();
  const actions = useMessageActions();
  const restrictions = useRestrictions(m.conversationId);
  const [editing, setEditing] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [dialog, setDialog] = useState<"todo" | "reminder" | null>(null);

  const meta = m.meta as { type?: string; link?: string; userId?: string } | null;
  if (m.kind === "SYSTEM" && meta?.type === "reminder") {
    return (
      <div className="px-4 py-1" data-seq={m.seq} data-message-id={m.id} data-testid="reminder-message">
        <div className="mx-auto flex max-w-xl items-start gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:border-amber-400/30 dark:bg-amber-400/10">
          <AlarmClockIcon className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="break-words">{m.body}</p>
            <p className="text-xs text-muted-foreground">
              {meta.userId && meta.userId !== myId
                ? t("Set by {name}", { name: names[meta.userId] ?? t("a former member") })
                : null}
              {meta.link?.startsWith("/w/") ? (
                <a href={meta.link} className="underline">
                  {t("View message")}
                </a>
              ) : null}{" "}
              · {clockTime(m.createdAt)}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (m.kind === "CALL") return <CallCard m={m} />;

  if (m.kind === "SYSTEM" && meta?.type === "crm") return <CrmCard m={m} />;

  if (m.kind === "SYSTEM") {
    return (
      <div className="px-4 py-1 text-center text-xs text-muted-foreground" data-seq={m.seq} data-message-id={m.id}>
        {m.body} · {clockTime(m.createdAt)}
      </div>
    );
  }

  const deleted = m.deletedAt !== null;
  const live = !m.pending && !deleted;
  const canDelete = live && !readOnly && (mine || canModerate);
  const isPoll = m.kind === "POLL" && m.poll !== null;
  const canEdit = live && !readOnly && mine && !isPoll;
  const D = delivery ? DELIVERY_ICON[delivery] : null;
  // In the thread panel quotes go to the thread composer; in the timeline to the main one.
  const composerKey = typingKey(m.conversationId, inThread ? (m.parentId ?? m.id) : undefined);
  const fail = (e: Error) => toast.error(e.message);

  async function save(content: RichDoc, plain: string) {
    if (!plain.trim() && !m.attachments.length) return;
    try {
      await actions.edit.mutateAsync({ id: m.id, content });
      setEditing(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not edit."));
    }
  }

  return (
    <div
      className={cn(
        "group relative flex gap-3 px-4 hover:bg-muted/50",
        compact ? "py-0.5" : "pt-2 pb-0.5",
        m.pinned && "bg-amber-50/60 dark:bg-amber-400/5",
        highlighted && "message-flash",
      )}
      data-seq={m.pending ? undefined : m.seq}
      data-message-id={m.pending ? undefined : m.id}
      data-testid="message"
    >
      <div className="w-8 shrink-0">
        {compact ? (
          <span className="invisible block pt-1 text-[10px] text-muted-foreground group-hover:visible">
            {clockTime(m.createdAt)}
          </span>
        ) : (
          <span className="relative block size-8">
            <UserAvatar name={senderName} image={senderImage} />
            {senderRole ? <RoleMark role={senderRole} label={t(ROLE_LABEL[senderRole])} /> : null}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {m.pinned ? (
          <p className="flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            <PinIcon className="size-3" aria-hidden />{" "}
            {t("Pinned by {name}", {
              name: m.pinned.byId === myId ? t("you") : (names[m.pinned.byId] ?? t("a former member")),
            })}
          </p>
        ) : null}
        {compact ? null : (
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold">{senderName}</span>
            {senderRole && !(m.senderId && botIds.includes(m.senderId)) ? (
              <RoleTag role={senderRole} className="self-center">
                {t(ROLE_LABEL[senderRole])}
              </RoleTag>
            ) : null}
            {m.senderId && botIds.includes(m.senderId) ? (
              <span className="rounded bg-muted px-1 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                {t("Bot")}
              </span>
            ) : m.senderId ? (
              <StatusBadge userId={m.senderId} className="self-center text-sm" />
            ) : null}
            <span className="text-xs text-muted-foreground" title={new Date(m.createdAt).toLocaleString()}>
              {clockTime(m.createdAt)}
            </span>
          </p>
        )}
        {m.forwardedFrom && !deleted ? (
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <ForwardIcon className="size-3" aria-hidden />{" "}
            {t("Forwarded from {name}", { name: m.forwardedFrom.senderName ?? t("a former member") })} ·{" "}
            {t(shortTime(m.forwardedFrom.createdAt))}
          </p>
        ) : null}
        {!deleted ? <Quoted m={m} onJump={onJump} /> : null}
        {editing ? (
          <div className="py-1">
            <div className="rounded-lg border bg-background p-2">
              <MessageEditor
                ariaLabel={t("Edit message")}
                placeholder={t("Edit message")}
                initialContent={m.content ?? plainTextToDoc(m.body)}
                autoFocus
                mentionables={() => []}
                onSubmit={(doc, plain) => {
                  void save(doc, plain);
                }}
                onEscape={() => setEditing(false)}
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </Button>
                }
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t("Enter to save · Esc to cancel")}</p>
          </div>
        ) : deleted ? (
          <p className="text-sm text-muted-foreground italic">{t("This message was deleted.")}</p>
        ) : isPoll ? (
          <PollCard m={m} readOnly={readOnly} canClose={mine || canModerate} />
        ) : (
          <div className={cn("flex items-end gap-1.5", m.pending && "text-muted-foreground")}>
            {m.body || m.content ? (
              <RichText content={m.content} body={m.body} myId={myId} names={names} className="min-w-0" />
            ) : null}
            {m.editedAt ? <span className="shrink-0 text-xs text-muted-foreground">(edited)</span> : null}
            {mine && D ? (
              <span
                className={cn("inline-flex shrink-0 -translate-y-0.5 transition-colors duration-300", D.className)}
                title={t(D.label)}
                data-testid="delivery"
                data-state={delivery}
              >
                <D.icon className="size-4" aria-label={t(D.label)} />
              </span>
            ) : null}
          </div>
        )}
        {!deleted ? <AttachmentList attachments={m.attachments} /> : null}
        {live ? <Reactions m={m} disabled={readOnly} /> : null}
        {!inThread && m.replyCount > 0 && !m.parentId ? (
          <button
            type="button"
            className="mt-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-primary hover:bg-primary/10"
            onClick={() => onOpenThread?.(m.id)}
            data-testid="thread-summary"
          >
            <MessageSquareReplyIcon className="size-3.5" aria-hidden />
            {m.replyCount === 1 ? t("1 reply") : t("{n} replies", { n: m.replyCount })}
            {m.lastReplyAt ? (
              <span className="font-normal text-muted-foreground">
                · {t("last {time}", { time: t(shortTime(m.lastReplyAt)) })}
              </span>
            ) : null}
          </button>
        ) : null}
        {m.pending === "failed" ? (
          <p className="flex items-center gap-2 text-xs text-destructive">
            {m.error ?? t("Not sent.")}
            <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => onRetry(m.clientMsgId)}>
              <RotateCwIcon className="size-3" /> {t("Retry")}
            </button>
            <button type="button" className="underline" onClick={() => onDiscard(m.clientMsgId)}>
              Discard
            </button>
          </p>
        ) : null}
      </div>
      {live && !editing ? (
        <div className="absolute top-0 end-3 flex -translate-y-1/2 items-center gap-0.5 rounded-md border bg-background p-0.5 opacity-0 shadow-sm group-focus-within:opacity-100 group-hover:opacity-100">
          {readOnly
            ? null
            : QUICK_REACTIONS.slice(0, 3).map((e) => (
                <button
                  key={e}
                  type="button"
                  aria-label={t("React with {emoji}", { emoji: e })}
                  className="rounded p-1 text-base leading-none hover:bg-accent"
                  onClick={() =>
                    actions.react.mutate(
                      { id: m.id, emoji: e, on: !m.reactions.find((r) => r.emoji === e)?.userIds.includes(myId) },
                      { onError: fail },
                    )
                  }
                >
                  {e}
                </button>
              ))}
          {readOnly ? null : (
            <EmojiPicker
              label={t("Add reaction")}
              onPick={(e) => actions.react.mutate({ id: m.id, emoji: e, on: true }, { onError: fail })}
            />
          )}
          {!inThread && !readOnly && onOpenThread ? (
            <button
              type="button"
              aria-label={t("Reply in thread")}
              title={t("Reply in thread")}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => onOpenThread(m.id)}
            >
              <MessageSquareReplyIcon className="size-4" />
            </button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("Message actions")}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <MoreHorizontalIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!readOnly ? (
                <DropdownMenuItem
                  onSelect={() => {
                    useQuote
                      .getState()
                      .set(composerKey, { id: m.id, senderId: m.senderId, body: m.body.slice(0, 300) || "Attachment" });
                    useComposerFocus.getState().request(composerKey);
                  }}
                >
                  <QuoteIcon /> {t("Reply with quote")}
                </DropdownMenuItem>
              ) : null}
              {!isPoll ? (
                <>
                  {restrictions.forward ? null : (
                    <DropdownMenuItem onSelect={() => setForwarding(true)}>
                      <ForwardIcon /> {t("Forward")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onSelect={async () => {
                      await navigator.clipboard.writeText(m.body);
                      toast.success(t("Copied"));
                    }}
                  >
                    <CopyIcon /> {t("Copy text")}
                  </DropdownMenuItem>
                </>
              ) : null}
              {!readOnly ? (
                <DropdownMenuItem onSelect={() => setDialog("todo")}>
                  <ListTodoIcon /> {t("Create to-do")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={async () => {
                  await navigator.clipboard.writeText(`${window.location.origin}${messageHref(slug, m)}`);
                  toast.success(t("Link copied"));
                }}
              >
                <LinkIcon /> {t("Copy link")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  actions.favorite.mutate(
                    { id: m.id, on: !favorited },
                    {
                      onSuccess: () => toast.success(favorited ? t("Removed from favorites") : t("Added to favorites")),
                      onError: fail,
                    },
                  )
                }
              >
                {favorited ? <StarOffIcon /> : <StarIcon />} {favorited ? t("Remove from favorites") : t("Add to favorites")}
              </DropdownMenuItem>
              {canPin && !readOnly && !m.parentId ? (
                <DropdownMenuItem onSelect={() => actions.pin.mutate({ id: m.id, pinned: !m.pinned }, { onError: fail })}>
                  {m.pinned ? <PinOffIcon /> : <PinIcon />} {m.pinned ? t("Unpin") : t("Pin to conversation")}
                </DropdownMenuItem>
              ) : null}
              {onMarkUnread && !m.parentId ? (
                <DropdownMenuItem onSelect={() => onMarkUnread(m.seq)}>
                  <MailIcon /> {t("Mark unread from here")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <RemindAboutMessageItems messageId={m.id} onCustom={() => setDialog("reminder")} />
              {canEdit ? (
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <PencilIcon /> {t("Edit")}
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
                          mine
                            ? t("Delete this message?")
                            : t("Delete this message for everyone? This is recorded in the audit log."),
                        )
                      )
                        return;
                      try {
                        await actions.remove.mutateAsync(m.id);
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : t("Could not delete."));
                      }
                    }}
                  >
                    <Trash2Icon /> {t("Delete")}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {dialog === "todo" ? (
        <TodoDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          conversationId={m.conversationId}
          source={{ messageId: m.id, text: m.poll?.question ?? m.body }}
        />
      ) : null}
      {dialog === "reminder" ? <ReminderDialog open onOpenChange={(o) => !o && setDialog(null)} messageId={m.id} /> : null}
      {forwarding ? <ForwardDialog messageId={m.id} preview={m.body} open={forwarding} onOpenChange={setForwarding} /> : null}
    </div>
  );
});

/** Closer CRM card in the CRM channel: a new application or a closed deal. Carries no client data. */
function CrmCard({ m }: { m: MessageDTO }) {
  const meta = m.meta as {
    event: "submitted" | "closed";
    leadId: string;
    closer: string;
    carrier: string | null;
    premiumCents: number | null;
    celebrate?: boolean;
    link: string;
  };
  const closed = meta.event === "closed";
  return (
    <div className="px-4 py-1" data-seq={m.seq} data-message-id={m.id} data-testid="crm-card">
      <div
        className={cn(
          "mx-auto flex max-w-xl items-center gap-3 rounded-md border px-3 py-2 text-sm",
          closed ? "border-emerald-300/70 bg-emerald-50 dark:border-emerald-400/30 dark:bg-emerald-400/10" : "bg-card",
        )}
      >
        <span aria-hidden className="text-lg">
          {closed ? (meta.celebrate ? "🎉" : "✅") : "📝"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {closed ? "Deal closed" : "New application"} · <span className="font-mono">{meta.leadId}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {meta.closer}
            {meta.carrier ? ` · ${meta.carrier}` : ""}
            {meta.premiumCents !== null ? ` · $${(meta.premiumCents / 100).toFixed(2)}/mo` : ""} · {clockTime(m.createdAt)}
          </p>
        </div>
        {meta.link?.startsWith("/w/") ? (
          <a href={meta.link} className="shrink-0 text-xs font-medium underline">
            Open in CRM
          </a>
        ) : null}
      </div>
    </div>
  );
}
