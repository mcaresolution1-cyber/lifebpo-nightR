"use client";

import type { NotificationPrefsDTO } from "@teamhub/core/realtime-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlayIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { currentPushSubscription, disablePush, enablePush, pushSupported } from "@/lib/notify/push";
import { playSound, SOUND_LABEL } from "@/lib/notify/sounds";
import { msg } from "@/lib/i18n/core";

const SOUNDS = ["chime", "pop", "bell", "soft", "none"] as const;
/** Monday first; values are JavaScript day numbers (0 = Sunday). */
const DAYS = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAME = [msg("Sun"), msg("Mon"), msg("Tue"), msg("Wed"), msg("Thu"), msg("Fri"), msg("Sat")];

function Row({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

function Switch({
  id,
  checked,
  onChange,
  label,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="group relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent bg-input transition-colors focus-visible:outline-2 focus-visible:outline-ring aria-checked:bg-primary"
    >
      <span className="pointer-events-none block size-5 rounded-full bg-background shadow-sm transition-transform group-aria-checked:translate-x-5 rtl:group-aria-checked:-translate-x-5" />
    </button>
  );
}

type PermissionState = NotificationPermission | "unsupported";

function readPermission(): PermissionState {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

export function NotificationSettings({
  initial,
  people,
  pushConfigured,
  emailConfigured,
  timezone,
}: {
  initial: NotificationPrefsDTO;
  people: { userId: string; name: string }[];
  pushConfigured: boolean;
  emailConfigured: boolean;
  timezone: string;
}) {
  const { slug } = useChat();
  const t = useT();
  const qc = useQueryClient();
  const { data: prefs = initial } = useQuery({
    queryKey: keys.prefs(slug),
    queryFn: () => api<NotificationPrefsDTO>(`/api/w/${slug}/me/prefs`),
    initialData: initial,
    staleTime: Infinity,
  });
  const [permission, setPermission] = useState<PermissionState>("default");
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [watchPick, setWatchPick] = useState("");

  useEffect(() => {
    // Browser-only state, read after mount so the server render matches.
    let alive = true;
    const p = readPermission();
    void currentPushSubscription().then((sub) => {
      if (!alive) return;
      setPermission(p);
      setPushOn(!!sub);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function save(patch: Partial<NotificationPrefsDTO>) {
    const before = qc.getQueryData<NotificationPrefsDTO>(keys.prefs(slug));
    qc.setQueryData<NotificationPrefsDTO>(keys.prefs(slug), (p) => (p ? { ...p, ...patch } : p));
    try {
      const next = await api<NotificationPrefsDTO>(`/api/w/${slug}/me/prefs`, { method: "PATCH", body: patch });
      qc.setQueryData(keys.prefs(slug), next);
    } catch (e) {
      qc.setQueryData(keys.prefs(slug), before);
      toast.error(e instanceof Error ? e.message : t("Could not save."));
    }
  }

  async function toggleDesktop(on: boolean) {
    if (on && readPermission() === "default") setPermission(await Notification.requestPermission());
    await save({ desktop: on });
  }

  async function togglePush(on: boolean) {
    setPushBusy(true);
    try {
      if (on) await enablePush(slug);
      else await disablePush(slug);
      setPushOn(on);
      setPermission(readPermission());
      toast.success(on ? t("Push notifications are on for this device") : t("Push notifications are off for this device"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not update."));
    } finally {
      setPushBusy(false);
    }
  }

  const watched = prefs.watchUserIds.map((id) => people.find((p) => p.userId === id)).filter((p) => !!p);
  const canWatch = people.filter((p) => !prefs.watchUserIds.includes(p.userId));

  return (
    <div className="grid gap-6">
      <section className="grid gap-4" aria-labelledby="alerts-h">
        <h3 id="alerts-h" className="text-sm font-semibold">
          {t("Alerts")}
        </h3>
        <Row
          label={t("Desktop notifications")}
          htmlFor="pref-desktop"
          hint={
            permission === "denied"
              ? t("Your browser blocks notifications for this site. Allow them in the site settings, then reload.")
              : permission === "unsupported"
                ? t("This browser does not support notifications.")
                : t("Shown while the app is open in the background.")
          }
        >
          <Switch id="pref-desktop" checked={prefs.desktop} onChange={(v) => void toggleDesktop(v)} />
        </Row>
        <Row
          label={t("Push notifications on this device")}
          htmlFor="pref-push"
          hint={
            !pushConfigured
              ? t("Not available: the server administrator has not set up push keys.")
              : !pushSupported()
                ? t("This browser does not support push. On iPhone, add the app to your home screen first.")
                : t("Alerts even when every tab is closed.")
          }
        >
          <Switch
            id="pref-push"
            checked={!!pushOn}
            onChange={(v) => {
              if (!pushBusy && pushConfigured && pushSupported()) void togglePush(v);
            }}
          />
        </Row>
        <Row label={t("Sound")} htmlFor="pref-sound">
          <div className="flex items-center gap-2">
            <NativeSelect
              id="pref-sound"
              className="w-40"
              value={prefs.sound}
              onChange={(e) => {
                playSound(e.target.value, { force: true });
                void save({ sound: e.target.value });
              }}
            >
              {SOUNDS.map((s) => (
                <option key={s} value={s}>
                  {t(SOUND_LABEL[s]!)}
                </option>
              ))}
            </NativeSelect>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={t("Play sound")}
              disabled={prefs.sound === "none"}
              onClick={() => playSound(prefs.sound, { force: true })}
            >
              <PlayIcon />
            </Button>
          </div>
        </Row>
      </section>

      <section className="grid gap-4" aria-labelledby="dnd-h">
        <h3 id="dnd-h" className="text-sm font-semibold">
          {t("Do Not Disturb schedule")}
        </h3>
        <Row
          label={t("Pause notifications on a schedule")}
          htmlFor="pref-dnd"
          hint={t("Times are in your time zone ({tz}). No alerts during these hours; messages stay unread for later.", {
            tz: timezone,
          })}
        >
          <Switch id="pref-dnd" checked={prefs.dndEnabled} onChange={(v) => void save({ dndEnabled: v })} />
        </Row>
        <fieldset disabled={!prefs.dndEnabled} className="grid gap-3 disabled:opacity-50">
          <legend className="sr-only">{t("Schedule")}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1">
              <Label htmlFor="pref-dnd-start">{t("From")}</Label>
              <input
                id="pref-dnd-start"
                type="time"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={prefs.dndStart}
                onChange={(e) => e.target.value && void save({ dndStart: e.target.value })}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="pref-dnd-end">{t("To")}</Label>
              <input
                id="pref-dnd-end"
                type="time"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={prefs.dndEnd}
                onChange={(e) => e.target.value && void save({ dndEnd: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-sm font-medium" id="dnd-days">
              {t("On these days")}
            </span>
            <div className="flex flex-wrap gap-1" role="group" aria-labelledby="dnd-days">
              {DAYS.map((d) => {
                const on = prefs.dndDays.includes(d);
                return (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={on ? "default" : "outline"}
                    aria-pressed={on}
                    onClick={() => void save({ dndDays: on ? prefs.dndDays.filter((x) => x !== d) : [...prefs.dndDays, d] })}
                  >
                    {t(DAY_NAME[d]!)}
                  </Button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("A schedule that runs past midnight belongs to the day it starts.")}
            </p>
          </div>
        </fieldset>
      </section>

      <section className="grid gap-4" aria-labelledby="email-h">
        <h3 id="email-h" className="text-sm font-semibold">
          {t("Email")}
        </h3>
        <Row
          label={t("Email me about unread messages")}
          htmlFor="pref-digest"
          hint={
            emailConfigured
              ? t("A summary of unread direct messages and mentions. Nothing is sent when you have caught up.")
              : t("Email is not set up on this server, so no digest will be sent.")
          }
        >
          <NativeSelect
            id="pref-digest"
            className="w-40"
            value={prefs.emailDigest}
            onChange={(e) => void save({ emailDigest: e.target.value as NotificationPrefsDTO["emailDigest"] })}
          >
            <option value="OFF">{t("Never")}</option>
            <option value="HOURLY">{t("Hourly")}</option>
            <option value="DAILY">{t("Daily")}</option>
          </NativeSelect>
        </Row>
      </section>

      <section className="grid gap-3" aria-labelledby="watch-h">
        <div>
          <h3 id="watch-h" className="text-sm font-semibold">
            {t("Coworker online alerts")}
          </h3>
          <p className="text-xs text-muted-foreground">{t("Get an alert when these people come online.")}</p>
        </div>
        {watched.length ? (
          <ul className="flex flex-wrap gap-1">
            {watched.map((p) => (
              <li key={p.userId} className="flex items-center gap-1 rounded-full border bg-muted py-0.5 ps-3 pe-1 text-sm">
                {p.name}
                <button
                  type="button"
                  className="rounded-full p-0.5 hover:bg-background"
                  aria-label={t("Stop alerts for {name}", { name: p.name })}
                  onClick={() => void save({ watchUserIds: prefs.watchUserIds.filter((id) => id !== p.userId) })}
                >
                  <XIcon className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex gap-2">
          <NativeSelect
            aria-label={t("Choose a coworker")}
            value={watchPick}
            onChange={(e) => setWatchPick(e.target.value)}
            className="max-w-xs"
          >
            <option value="">{t("Choose a coworker…")}</option>
            {canWatch.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
          <Button
            type="button"
            variant="outline"
            disabled={!watchPick}
            onClick={() => {
              void save({ watchUserIds: [...prefs.watchUserIds, watchPick] });
              setWatchPick("");
            }}
          >
            {t("Add")}
          </Button>
        </div>
      </section>
    </div>
  );
}
