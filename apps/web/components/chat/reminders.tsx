"use client";

import type { ReminderDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClockIcon, BellIcon, CheckIcon, HashIcon, PlusIcon, RepeatIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useConversations } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { msg, type TFunction } from "@/lib/i18n/core";
import { toLocalInput } from "./poll";
import { PanelFrame } from "./side-panels";

type Repeat = ReminderDTO["repeat"];
export const REPEAT_LABEL: Record<Repeat, string> = {
  NONE: msg("Does not repeat"),
  DAILY: msg("Every day"),
  WEEKDAYS: msg("Every weekday (Mon–Fri)"),
  WEEKLY: msg("Every week"),
  MONTHLY: msg("Every month"),
};

const at = (d: Date, h: number, m = 0) => {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x;
};

/** Quick choices for "when", in the browser's local time. */
export function reminderPresets(t: TFunction, now = new Date()): { label: string; at: Date }[] {
  const tomorrow = at(new Date(now.getTime() + 86_400_000), 9);
  const monday = at(new Date(now.getTime() + ((8 - now.getDay()) % 7 || 7) * 86_400_000), 9);
  return [
    { label: t("In 20 minutes"), at: new Date(now.getTime() + 20 * 60_000) },
    { label: t("In 1 hour"), at: new Date(now.getTime() + 60 * 60_000) },
    { label: t("In 3 hours"), at: new Date(now.getTime() + 3 * 60 * 60_000) },
    { label: t("Tomorrow at 9:00"), at: tomorrow },
    { label: t("Next Monday at 9:00"), at: monday },
  ];
}

export function useReminderMutations() {
  const { slug } = useChat();
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.reminders(slug) });
  const onError = (e: Error) => toast.error(e.message);
  return {
    create: useMutation({
      mutationFn: (body: { text?: string; at: string; repeat?: Repeat; conversationId?: string; messageId?: string }) =>
        api<ReminderDTO>(`/api/w/${slug}/reminders`, { method: "POST", body }),
      onSuccess: refresh,
      onError,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/w/${slug}/reminders/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
      onError,
    }),
    snooze: useMutation({
      mutationFn: ({ id, at }: { id: string; at: string }) =>
        api<ReminderDTO>(`/api/w/${slug}/reminders/${id}/snooze`, { method: "POST", body: { at } }),
      onSuccess: refresh,
      onError,
    }),
  };
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** "Remind me about this message" items for a message's menu. */
export function RemindAboutMessageItems({ messageId, onCustom }: { messageId: string; onCustom: () => void }) {
  const t = useT();
  const { create } = useReminderMutations();
  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-1.5">
        <AlarmClockIcon className="size-3.5" aria-hidden /> {t("Remind me about this")}
      </DropdownMenuLabel>
      {reminderPresets(t)
        .slice(0, 4)
        .map((p) => (
          <DropdownMenuItem
            key={p.label}
            onSelect={() =>
              create.mutate(
                { messageId, at: p.at.toISOString() },
                { onSuccess: () => toast.success(t("I'll remind you {when}", { when: when(p.at.toISOString()) })) },
              )
            }
          >
            {p.label}
          </DropdownMenuItem>
        ))}
      <DropdownMenuItem onSelect={onCustom}>{t("Custom…")}</DropdownMenuItem>
    </>
  );
}

export function ReminderDialog({
  open,
  onOpenChange,
  conversationId,
  messageId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Offer "post in this conversation". */
  conversationId?: string | null;
  messageId?: string;
}) {
  const t = useT();
  const { create } = useReminderMutations();
  const { data: conversations = [] } = useConversations();
  const conv = conversationId ? conversations.find((c) => c.id === conversationId) : null;
  const [text, setText] = useState("");
  const [time, setTime] = useState(() => toLocalInput(reminderPresets(t)[1]!.at));
  const [repeat, setRepeat] = useState<Repeat>("NONE");
  const [where, setWhere] = useState<"me" | "conversation">("me");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{messageId ? t("Remind me about this message") : t("New reminder")}</DialogTitle>
          <DialogDescription>{t("Reminders use your time zone from your profile settings.")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(
              {
                text,
                at: new Date(time).toISOString(),
                repeat,
                ...(where === "conversation" && conversationId ? { conversationId } : {}),
                ...(messageId ? { messageId } : {}),
              },
              {
                onSuccess: () => {
                  toast.success(t("Reminder set"));
                  setText("");
                  onOpenChange(false);
                },
              },
            );
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reminder-text">{t("Remind about")}</Label>
            <Input
              id="reminder-text"
              value={text}
              maxLength={500}
              autoFocus
              placeholder={messageId ? t("Optional note") : t("e.g. Send the shift report")}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reminder-time">{t("When")}</Label>
            <Input
              id="reminder-time"
              type="datetime-local"
              value={time}
              min={toLocalInput(new Date())}
              onChange={(e) => setTime(e.target.value)}
            />
            <div className="flex flex-wrap gap-1">
              {reminderPresets(t).map((p) => (
                <Button
                  key={p.label}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setTime(toLocalInput(p.at))}
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reminder-repeat">{t("Repeat")}</Label>
            <NativeSelect id="reminder-repeat" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
              {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
                <option key={r} value={r}>
                  {t(REPEAT_LABEL[r])}
                </option>
              ))}
            </NativeSelect>
          </div>
          {conv && !messageId && !conv.archived ? (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 font-medium">{t("Who gets it")}</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name="where" checked={where === "me"} onChange={() => setWhere("me")} />
                {t("Just me")}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="where" checked={where === "conversation"} onChange={() => setWhere("conversation")} />
                {conv.kind === "CHANNEL" ? t("Post it in #{name}", { name: conv.name }) : t("Post it in this conversation")}
              </label>
            </fieldset>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={(!text.trim() && !messageId) || !time || create.isPending}>
              {t("Set reminder")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReminderRow({ r }: { r: ReminderDTO }) {
  const t = useT();
  const { data: conversations = [] } = useConversations();
  const { remove, snooze } = useReminderMutations();
  const conv = r.conversationId ? conversations.find((c) => c.id === r.conversationId) : null;
  const done = r.nextRunAt === null;
  return (
    <li className="group flex items-start gap-2 rounded-md border p-2 text-sm" data-testid="reminder">
      {done ? (
        <CheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
      ) : (
        <BellIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className={done ? "text-muted-foreground" : undefined}>{r.text}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{done ? t("Delivered {time}", { time: when(r.lastRunAt!) }) : when(r.nextRunAt!)}</span>
          {r.repeat !== "NONE" ? (
            <span className="inline-flex items-center gap-1">
              <RepeatIcon className="size-3" aria-hidden /> {t(REPEAT_LABEL[r.repeat])}
            </span>
          ) : null}
          {conv ? (
            <span className="inline-flex items-center gap-0.5">
              <HashIcon className="size-3" aria-hidden /> {conv.name}
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        {!done ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("Snooze")}>
                <AlarmClockIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t("Move to")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {reminderPresets(t)
                .slice(0, 4)
                .map((p) => (
                  <DropdownMenuItem key={p.label} onSelect={() => snooze.mutate({ id: r.id, at: p.at.toISOString() })}>
                    {p.label}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label={t("Delete reminder")} onClick={() => remove.mutate(r.id)}>
          <Trash2Icon />
        </Button>
      </div>
    </li>
  );
}

export function RemindersPanel({
  currentConversationId,
  onClose,
}: {
  currentConversationId: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const { slug } = useChat();
  const [creating, setCreating] = useState(false);
  const { data: reminders = [], isLoading } = useQuery({
    queryKey: keys.reminders(slug),
    queryFn: () => api<ReminderDTO[]>(`/api/w/${slug}/reminders`),
  });
  const upcoming = reminders.filter((r) => r.nextRunAt);
  const done = reminders.filter((r) => !r.nextRunAt);
  return (
    <PanelFrame title={t("Reminders")} onClose={onClose} testId="reminders">
      <Button size="sm" className="self-start" onClick={() => setCreating(true)}>
        <PlusIcon /> {t("New reminder")}
      </Button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : (
          <>
            <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("Upcoming")}</h3>
            {upcoming.length ? (
              <ul className="flex flex-col gap-1.5">
                {upcoming.map((r) => (
                  <ReminderRow key={r.id} r={r} />
                ))}
              </ul>
            ) : (
              <p className="py-3 text-sm text-muted-foreground">
                {t("No reminders yet. Use a message's menu to be reminded about it.")}
              </p>
            )}
            {done.length ? (
              <>
                <h3 className="mt-4 mb-1.5 text-xs font-semibold text-muted-foreground">{t("Delivered")}</h3>
                <ul className="flex flex-col gap-1.5">
                  {done.map((r) => (
                    <ReminderRow key={r.id} r={r} />
                  ))}
                </ul>
              </>
            ) : null}
          </>
        )}
      </div>
      {creating ? <ReminderDialog open onOpenChange={setCreating} conversationId={currentConversationId} /> : null}
    </PanelFrame>
  );
}
