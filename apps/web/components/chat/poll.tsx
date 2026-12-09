"use client";

import type { MessageDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BarChart3Icon, CheckIcon, LockIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/chat/api-client";
import { applyMessageToList, upsertMessages } from "@/lib/chat/cache";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

const MAX_OPTIONS = 10;

/** Local "YYYY-MM-DDTHH:mm" for datetime-local inputs. */
export function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PollDialog({
  conversationId,
  open,
  onOpenChange,
}: {
  conversationId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const { slug, myId, names } = useChat();
  const qc = useQueryClient();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [closes, setCloses] = useState("");

  const reset = () => {
    setQuestion("");
    setOptions(["", ""]);
    setMulti(false);
    setAnonymous(false);
    setCloses("");
  };
  const create = useMutation({
    mutationFn: () =>
      api<MessageDTO>(`/api/w/${slug}/conversations/${conversationId}/polls`, {
        method: "POST",
        body: {
          clientMsgId: crypto.randomUUID(),
          question,
          options,
          multi,
          anonymous,
          closesAt: closes ? new Date(closes).toISOString() : null,
        },
      }),
    onSuccess: (m) => {
      upsertMessages(qc, conversationId, [m]);
      applyMessageToList(qc, slug, m, { myId, viewing: true, senderName: names[myId] });
      reset();
      onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });

  const filled = options.filter((o) => o.trim()).length;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Create a poll")}</DialogTitle>
          <DialogDescription>{t("Everyone in this conversation can vote.")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="poll-question">{t("Question")}</Label>
            <Input
              id="poll-question"
              value={question}
              maxLength={300}
              autoFocus
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("What should we decide?")}
            />
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t("Options")}</legend>
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <Input
                  value={o}
                  maxLength={100}
                  aria-label={t("Option {n}", { n: i + 1 })}
                  onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
                />
                {options.length > 2 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("Remove option {n}", { n: i + 1 })}
                    onClick={() => setOptions(options.filter((_, j) => j !== i))}
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </div>
            ))}
            {options.length < MAX_OPTIONS ? (
              <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setOptions([...options, ""])}>
                <PlusIcon /> {t("Add option")}
              </Button>
            ) : null}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} />
            {t("Allow several choices")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
            {t("Anonymous (nobody sees who voted for what)")}
          </label>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="poll-closes">{t("Closes (optional)")}</Label>
            <Input
              id="poll-closes"
              type="datetime-local"
              value={closes}
              min={toLocalInput(new Date())}
              onChange={(e) => setCloses(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={!question.trim() || filled < 2 || create.isPending}>
              {t("Post poll")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PollCard({ m, readOnly, canClose }: { m: MessageDTO; readOnly?: boolean; canClose: boolean }) {
  const t = useT();
  const { slug, names, myId } = useChat();
  const qc = useQueryClient();
  const poll = m.poll!;
  const closed = poll.closedAt !== null || (poll.closesAt !== null && new Date(poll.closesAt) <= new Date());
  const mine = new Set(poll.myVotes ?? []);
  const total = poll.options.reduce((n, o) => n + o.votes, 0);

  const vote = useMutation({
    mutationFn: (optionIds: string[]) =>
      api<MessageDTO>(`/api/w/${slug}/messages/${m.id}/poll`, { method: "POST", body: { optionIds } }),
    onSuccess: (dto) => upsertMessages(qc, dto.conversationId, [dto]),
    onError: (e) => toast.error(e.message),
  });
  const close = useMutation({
    mutationFn: () => api<MessageDTO>(`/api/w/${slug}/messages/${m.id}/poll/close`, { method: "POST" }),
    onSuccess: (dto) => upsertMessages(qc, dto.conversationId, [dto]),
    onError: (e) => toast.error(e.message),
  });

  const toggle = (id: string) => {
    if (closed || readOnly) return;
    if (poll.multi) vote.mutate(mine.has(id) ? [...mine].filter((x) => x !== id) : [...mine, id]);
    else vote.mutate(mine.has(id) ? [] : [id]);
  };

  return (
    <div className="mt-1 max-w-md rounded-lg border bg-card p-3" data-testid="poll">
      <p className="flex items-start gap-2 text-sm font-semibold">
        <BarChart3Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        {poll.question}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {[
          poll.multi ? t("Choose any") : t("Choose one"),
          poll.anonymous ? t("Anonymous") : null,
          closed ? t("Closed") : poll.closesAt ? t("Closes {time}", { time: new Date(poll.closesAt).toLocaleString() }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <ul className="mt-2 flex flex-col gap-1.5" role={poll.multi ? "group" : "radiogroup"} aria-label={poll.question}>
        {poll.options.map((o) => {
          const pct = total ? Math.round((o.votes / total) * 100) : 0;
          const chosen = mine.has(o.id);
          const who = o.voterIds.map((id) => (id === myId ? t("you") : (names[id] ?? t("a former member")))).join(", ");
          return (
            <li key={o.id}>
              <button
                type="button"
                role={poll.multi ? "checkbox" : "radio"}
                aria-checked={chosen}
                disabled={closed || readOnly || vote.isPending}
                onClick={() => toggle(o.id)}
                title={who || undefined}
                className={cn(
                  "relative flex w-full items-center gap-2 overflow-hidden rounded-md border px-2.5 py-1.5 text-start text-sm",
                  chosen ? "border-primary" : "hover:bg-accent",
                  (closed || readOnly) && "cursor-default hover:bg-transparent",
                )}
              >
                <span
                  aria-hidden
                  className={cn("absolute inset-y-0 start-0 bg-primary/10", chosen && "bg-primary/20")}
                  style={{ width: `${pct}%` }}
                />
                <span
                  className={cn(
                    "relative flex size-4 shrink-0 items-center justify-center border",
                    poll.multi ? "rounded" : "rounded-full",
                    chosen && "border-primary bg-primary text-primary-foreground",
                  )}
                >
                  {chosen ? <CheckIcon className="size-3" /> : null}
                </span>
                <span className="relative min-w-0 flex-1 truncate">{o.text}</span>
                <span className="relative shrink-0 text-xs tabular-nums text-muted-foreground">
                  {o.votes} · {pct}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
        <span>{poll.voters === 1 ? t("1 person voted") : t("{n} people voted", { n: poll.voters })}</span>
        {canClose && !closed && !readOnly ? (
          <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => close.mutate()}>
            <LockIcon className="size-3" /> {t("Close poll")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
