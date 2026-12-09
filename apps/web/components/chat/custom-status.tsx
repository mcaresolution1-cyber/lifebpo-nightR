"use client";

import type { CustomStatusDTO } from "@teamhub/core/realtime-types";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { useCustomStatus, useStatusOf } from "@/lib/notify/status";
import { cn } from "@/lib/utils";
import { EmojiPicker } from "./emoji-picker";
import { msg } from "@/lib/i18n/core";

/** "🍔 At lunch" next to a name. `withText` shows the text too; otherwise it is the tooltip. */
export function StatusBadge({ userId, withText = false, className }: { userId: string; withText?: boolean; className?: string }) {
  const status = useStatusOf(userId);
  const t = useT();
  if (!status) return null;
  const label = [status.text, status.expiresAt ? t("until {time}", { time: untilLabel(status.expiresAt) }) : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1", className)} title={label || undefined}>
      {status.emoji ? (
        <span role="img" aria-label={label || t("Status")}>
          {status.emoji}
        </span>
      ) : null}
      {withText && status.text ? <span className="truncate text-xs text-muted-foreground">{status.text}</span> : null}
    </span>
  );
}

function untilLabel(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

type Expiry = "never" | "30m" | "1h" | "4h" | "today" | "week";

const EXPIRY_LABEL: Record<Expiry, string> = {
  never: msg("Don't clear"),
  "30m": msg("30 minutes"),
  "1h": msg("1 hour"),
  "4h": msg("4 hours"),
  today: msg("Today"),
  week: msg("This week"),
};

/** Absolute expiry for a choice, in local time. */
export function expiryFor(choice: Expiry, now = new Date()): string | null {
  const d = new Date(now);
  switch (choice) {
    case "never":
      return null;
    case "30m":
      return new Date(now.getTime() + 30 * 60_000).toISOString();
    case "1h":
      return new Date(now.getTime() + 60 * 60_000).toISOString();
    case "4h":
      return new Date(now.getTime() + 4 * 60 * 60_000).toISOString();
    case "today":
      d.setHours(23, 59, 59, 0);
      return d.toISOString();
    case "week": {
      // End of Sunday.
      d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
      d.setHours(23, 59, 59, 0);
      return d.toISOString();
    }
  }
}

const PRESETS: { emoji: string; text: string; expiry: Expiry }[] = [
  { emoji: "📅", text: msg("In a meeting"), expiry: "1h" },
  { emoji: "🎧", text: msg("Focusing"), expiry: "4h" },
  { emoji: "🍔", text: msg("At lunch"), expiry: "1h" },
  { emoji: "🚗", text: msg("Commuting"), expiry: "30m" },
  { emoji: "🤒", text: msg("Out sick"), expiry: "today" },
  { emoji: "🌴", text: msg("On leave"), expiry: "never" },
];

export function SetStatusDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { slug, myId } = useChat();
  const current = useStatusOf(myId);
  const t = useT();
  const [emoji, setEmoji] = useState(current?.emoji ?? "💬");
  const [text, setText] = useState(current?.text ?? "");
  const [expiry, setExpiry] = useState<Expiry>(current?.expiresAt ? "today" : "never");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function save(status: { emoji: string; text: string; expiresAt: string | null } | null) {
    setSaving(true);
    setError(undefined);
    try {
      const res = await api<{ status: CustomStatusDTO | null }>(`/api/w/${slug}/me/status`, {
        method: "PUT",
        body: { status: status ? { ...status, text: status.text.trim() || null } : null },
      });
      useCustomStatus.getState().merge({ [myId]: res.status });
      toast.success(res.status ? t("Status set") : t("Status cleared"));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Something went wrong."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Set a status")}</DialogTitle>
          <DialogDescription>{t("Coworkers see it next to your name until it clears.")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ emoji, text, expiresAt: expiryFor(expiry) });
          }}
        >
          <div className="flex items-end gap-2">
            <EmojiPicker
              align="start"
              onPick={setEmoji}
              trigger={
                <Button type="button" variant="outline" size="icon" aria-label={t("Choose emoji")} className="text-lg">
                  {emoji}
                </Button>
              }
            />
            <div className="grid flex-1 gap-1">
              <Label htmlFor="status-text">{t("What's your status?")}</Label>
              <Input
                id="status-text"
                value={text}
                maxLength={100}
                onChange={(e) => setText(e.target.value)}
                placeholder={t("In a meeting")}
                autoFocus
              />
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t("Suggestions")}</span>
            <div className="flex flex-wrap gap-1">
              {PRESETS.map((p) => (
                <Button
                  key={p.text}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEmoji(p.emoji);
                    setText(t(p.text));
                    setExpiry(p.expiry);
                  }}
                >
                  <span aria-hidden>{p.emoji}</span> {t(p.text)}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="status-expiry">{t("Clear after")}</Label>
            <NativeSelect id="status-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value as Expiry)}>
              {(Object.keys(EXPIRY_LABEL) as Expiry[]).map((k) => (
                <option key={k} value={k}>
                  {t(EXPIRY_LABEL[k])}
                </option>
              ))}
            </NativeSelect>
          </div>
          <FormMessage message={error} />
          <DialogFooter>
            {current ? (
              <Button type="button" variant="ghost" disabled={saving} onClick={() => void save(null)}>
                {t("Clear status")}
              </Button>
            ) : null}
            <Button type="submit" disabled={saving || (!text.trim() && !emoji)}>
              {saving ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
