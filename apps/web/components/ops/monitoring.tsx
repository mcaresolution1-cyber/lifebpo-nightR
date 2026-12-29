"use client";

import { ActivityIcon } from "lucide-react";
import type { BreakTypeDTO } from "@teamhub/core";
import {
  type ActivityReportRowDTO,
  type ActivityShotDTO,
  type ConsentRowDTO,
  type ConsentState,
  type MonitoringPolicyDTO,
  type MonitoringStateDTO,
  monitoringTerms,
  RAW_ACCESS_REASON_LABEL,
  type MyActivityDTO,
  type RawAccessReasonName,
  type ViewRecordDTO,
} from "@teamhub/core/monitoring-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, EyeIcon, MonitorIcon, MonitorOffIcon, PlusIcon, ShieldCheckIcon } from "lucide-react";
import Link from "next/link";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api, ApiError } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { Empty, type Option, useZonedFormat } from "./common";

/*
 * Transparent activity monitoring in the browser. Capture only runs while the server says it may (monitored role,
 * consent given, clocked in, not on a break); the person always sees the banner, the browser's own screen-sharing
 * bar, and everything captured in My Activity. There is no hidden mode.
 */

const SAMPLE_MS = 5_000;
const TICK_MS = 60_000;
const SHOT_MAX_WIDTH = 1280;

interface MonitoringCtx {
  state: MonitoringStateDTO | undefined;
  sharing: boolean;
  lastShotAt: string | null;
  startSharing: () => Promise<void>;
  openTerms: () => void;
}

const Ctx = createContext<MonitoringCtx | null>(null);

export function useMonitoring() {
  return useContext(Ctx);
}

type IdleDetectorLike = EventTarget & {
  userState: "active" | "idle" | null;
  screenState: "locked" | "unlocked" | null;
  start(o: { threshold: number; signal: AbortSignal }): Promise<void>;
};
type IdleDetectorClass = { new (): IdleDetectorLike; requestPermission(): Promise<"granted" | "denied"> };
const idleDetectorClass = () =>
  typeof window === "undefined" ? undefined : (window as unknown as { IdleDetector?: IdleDetectorClass }).IdleDetector;

/** A detached, muted video element playing the shared screen, used only to draw a frame for a screenshot. */
function playOffscreen(stream: MediaStream) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  void video.play().catch(() => undefined);
  return video;
}

export function MonitoringProvider({ slug, children }: { slug: string; children: ReactNode }) {
  const qc = useQueryClient();
  const stateKey = keys.ops(slug, "monitoring", "state");
  const q = useQuery({
    queryKey: stateKey,
    queryFn: () => api<MonitoringStateDTO>(`/api/w/${slug}/monitoring/state`),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const s = q.data;
  const capturing = !!s?.capturing;
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const surfaceRef = useRef("unknown");
  const [streamId, setStreamId] = useState<string | null>(null);
  const [idleGranted, setIdleGranted] = useState(false);
  const [lastShotAt, setLastShotAt] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const refresh = useCallback(() => void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") }), [qc, slug]);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // Capture stops the moment it is no longer allowed (break, clock-out, consent withdrawn, policy off).
  useEffect(() => {
    if (!capturing) stopTracks();
  }, [capturing, stopTracks]);
  useEffect(() => stopTracks, [stopTracks]);
  const sharing = capturing && streamId !== null;

  const startSharing = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error("This browser cannot share the screen. Use a recent Chrome, Edge or Firefox.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: false });
    } catch {
      return; // The person chose not to share; the banner keeps asking.
    }
    stopTracks();
    const track = stream.getVideoTracks()[0];
    surfaceRef.current = (track?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface ?? "unknown";
    streamRef.current = stream;
    videoRef.current = playOffscreen(stream);
    const id = stream.id;
    track?.addEventListener("ended", () => {
      if (streamRef.current?.id === id) streamRef.current = null;
      setStreamId((cur) => (cur === id ? null : cur));
    });
    setStreamId(id);
    // Whole-computer idle detection where the browser offers it (asked once, the person can refuse).
    const ID = idleDetectorClass();
    if (ID && !idleGranted) {
      try {
        setIdleGranted((await ID.requestPermission()) === "granted");
      } catch {
        /* Falls back to activity in Nightrr. */
      }
    }
  }, [idleGranted, stopTracks]);

  // Activity: sampled every 5 seconds, reported about once a minute while capture runs.
  const idleMinutes = s?.policy.idleMinutes ?? 5;
  useEffect(() => {
    if (!capturing) return;
    const idleMs = idleMinutes * 60_000;
    let lastInput = Date.now();
    let systemIdle: boolean | null = null;
    let active = 0;
    let idle = 0;
    const onInput = () => {
      lastInput = Date.now();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    const abort = new AbortController();
    const ID = idleDetectorClass();
    if (ID && idleGranted) {
      const detector = new ID();
      detector.addEventListener("change", () => {
        systemIdle = detector.userState === "idle" || detector.screenState === "locked";
      });
      detector
        .start({ threshold: Math.max(60_000, idleMs), signal: abort.signal })
        .then(() => {
          systemIdle = false;
        })
        .catch(() => undefined);
    }
    const isIdle = () => systemIdle ?? Date.now() - lastInput > idleMs;
    const sample = setInterval(() => {
      if (isIdle()) idle += SAMPLE_MS / 1000;
      else active += SAMPLE_MS / 1000;
    }, SAMPLE_MS);
    const send = setInterval(() => {
      const body = {
        activeSeconds: active,
        idleSeconds: idle,
        idle: isIdle(),
        sharing: !!streamRef.current?.active,
        idleSource: systemIdle === null ? "page" : "system",
      };
      active = 0;
      idle = 0;
      api(`/api/w/${slug}/monitoring/tick`, { method: "POST", body }).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 409) refresh();
      });
    }, TICK_MS);
    return () => {
      events.forEach((e) => window.removeEventListener(e, onInput));
      abort.abort();
      clearInterval(sample);
      clearInterval(send);
    };
  }, [capturing, idleMinutes, idleGranted, slug, refresh]);

  // Screenshots: one frame of the shared screen every N minutes, downscaled, while sharing and capture is allowed.
  const captureMinutes = s?.policy.captureMinutes ?? 10;
  useEffect(() => {
    if (!sharing) return;
    let cancelled = false;
    const shoot = async () => {
      const video = videoRef.current;
      if (cancelled || !video || !streamRef.current?.active || !video.videoWidth) return;
      const scale = Math.min(1, SHOT_MAX_WIDTH / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.6));
      if (!blob || cancelled) return;
      const res = await fetch(`/api/w/${slug}/monitoring/shots`, {
        method: "POST",
        headers: { "content-type": "image/jpeg", "x-file-name": "screenshot.jpg", "x-capture-surface": surfaceRef.current },
        body: blob,
        credentials: "same-origin",
      }).catch(() => null);
      if (res?.ok) {
        setLastShotAt(new Date().toISOString());
        void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring", "me") });
      } else if (res?.status === 409) refresh();
    };
    const first = setTimeout(() => void shoot(), 10_000);
    const every = setInterval(() => void shoot(), captureMinutes * 60_000);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [sharing, captureMinutes, slug, qc, refresh]);

  const needsDecision = s?.consent === "needed";
  const ctx: MonitoringCtx = {
    state: s,
    sharing,
    lastShotAt: lastShotAt ?? s?.lastScreenshotAt ?? null,
    startSharing,
    openTerms: () => setTermsOpen(true),
  };
  return (
    <Ctx.Provider value={ctx}>
      {children}
      {s?.monitored ? (
        <ConsentDialog
          slug={slug}
          state={s}
          open={termsOpen || (needsDecision && !dismissed)}
          onClose={() => {
            setTermsOpen(false);
            setDismissed(true);
          }}
          onDecided={() => {
            setTermsOpen(false);
            refresh();
          }}
        />
      ) : null}
    </Ctx.Provider>
  );
}

function TermsList({ policy }: { policy: MonitoringPolicyDTO }) {
  const t = useT();
  const terms = monitoringTerms(policy);
  const section = (title: string, items: string[]) => (
    <div className="grid gap-1">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="list-disc space-y-1 ps-5 text-sm">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="grid max-h-[55vh] gap-3 overflow-y-auto pe-1" lang="en">
      {section(t("What is captured"), terms.captured)}
      {section(t("What is never captured"), terms.notCaptured)}
      {section(t("Who can see it"), terms.access)}
      {section(t("How long it is kept"), [terms.retention])}
      {section(t("Your choice"), [terms.choice])}
    </div>
  );
}

function ConsentDialog({
  slug,
  state,
  open,
  onClose,
  onDecided,
}: {
  slug: string;
  state: MonitoringStateDTO;
  open: boolean;
  onClose: () => void;
  onDecided: () => void;
}) {
  const t = useT();
  const decide = useMutation({
    mutationFn: (decision: "AGREED" | "DECLINED" | "WITHDRAWN") =>
      api(`/api/w/${slug}/monitoring/consent`, {
        method: "POST",
        body: { decision, termsVersion: state.policy.termsVersion },
      }),
    onSuccess: (_d, decision) => {
      toast.success(
        decision === "AGREED"
          ? t("Thank you. Monitoring starts when you clock in and share your screen.")
          : t("Recorded. Nothing will be captured."),
      );
      onDecided();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const agreed = state.consent === "agreed";
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="sm:max-w-xl" aria-describedby="monitoring-terms-intro">
        <DialogHeader>
          <DialogTitle>{t("Activity monitoring at this workspace")}</DialogTitle>
          <DialogDescription id="monitoring-terms-intro">
            {t("Please read what is recorded while you work, who can see it and for how long. Version {v}.", {
              v: state.policy.termsVersion,
            })}
          </DialogDescription>
        </DialogHeader>
        <TermsList policy={state.policy} />
        <DialogFooter>
          {agreed ? (
            <Button variant="outline" onClick={() => decide.mutate("WITHDRAWN")} disabled={decide.isPending}>
              {t("Withdraw consent")}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => decide.mutate("DECLINED")} disabled={decide.isPending}>
                {t("I don't agree")}
              </Button>
              <Button onClick={() => decide.mutate("AGREED")} disabled={decide.isPending}>
                <ShieldCheckIcon /> {t("I agree")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The indicator above every page while monitoring applies to me. It has no close button. */
export function MonitoringBar({ slug }: { slug: string }) {
  const t = useT();
  const m = useMonitoring();
  const f = useZonedFormat(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const s = m?.state;
  if (!m || !s?.monitored) return null;
  const href = `/w/${slug}/attendance?tab=activity`;
  const base = "flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm";
  if (s.consent === "needed")
    return (
      <div
        role="status"
        aria-label={t("Monitoring status")}
        className={`${base} bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100`}
      >
        <ShieldCheckIcon className="size-4" aria-hidden />
        <span className="flex-1">{t("This workspace uses activity monitoring. Your decision is needed.")}</span>
        <Button size="sm" variant="outline" onClick={m.openTerms}>
          {t("Read and decide")}
        </Button>
      </div>
    );
  if (s.capturing)
    return m.sharing ? (
      <div
        role="status"
        aria-label={t("Monitoring status")}
        className={`${base} bg-sky-50 text-sky-950 dark:bg-sky-950/40 dark:text-sky-100`}
      >
        <MonitorIcon className="size-4" aria-hidden />
        <span className="flex-1 font-medium">
          {t("Monitoring active: a screenshot every {n} minutes and your active time.", {
            n: s.policy.captureMinutes,
          })}
          {m.lastShotAt ? ` ${t("Last screenshot {time}.", { time: f.time(m.lastShotAt) })}` : ""}
        </span>
        <Link href={href} className="underline underline-offset-2">
          {t("See what was captured")}
        </Link>
      </div>
    ) : (
      <div
        role="status"
        aria-label={t("Monitoring status")}
        className={`${base} bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100`}
      >
        <MonitorOffIcon className="size-4" aria-hidden />
        <span className="flex-1 font-medium">
          {t("Monitoring active: your screen is not shared. Your manager sees time without sharing.")}
        </span>
        <Button size="sm" onClick={() => void m.startSharing()}>
          {t("Share your screen")}
        </Button>
        <Link href={href} className="underline underline-offset-2">
          {t("My Activity")}
        </Link>
      </div>
    );
  if (s.consent === "agreed")
    return (
      <div role="status" aria-label={t("Monitoring status")} className={`${base} bg-muted/60 text-muted-foreground`}>
        <ShieldCheckIcon className="size-4" aria-hidden />
        <span className="flex-1">
          {s.notCapturing === "on_break"
            ? t("Monitoring paused: you are on a break.")
            : s.notCapturing === "clocked_out"
              ? t("Monitoring off: you are not clocked in.")
              : t("Monitoring is not capturing right now.")}
        </span>
        <Link href={href} className="underline underline-offset-2">
          {t("My Activity")}
        </Link>
      </div>
    );
  return null;
}

// ── My Activity ───────────────────────────────────────────────────────────────────────────────────

const CONSENT_LABEL: Record<ConsentState, string> = {
  not_required: msg("Not monitored"),
  needed: msg("Decision needed"),
  agreed: msg("Agreed"),
  declined: msg("Declined"),
  withdrawn: msg("Withdrawn"),
};

function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const minutes = (n: number) => `${Math.floor(n / 60)}h ${String(n % 60).padStart(2, "0")}m`;

function daysLeft(iso: string) {
  return Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));
}

function ShotImage({ slug, shot, grantId, alt }: { slug: string; shot: ActivityShotDTO; grantId?: string; alt: string }) {
  const link = useQuery({
    queryKey: ["monitoring-shot", slug, shot.id, grantId ?? "own"],
    queryFn: () =>
      api<{ url: string }>(`/api/w/${slug}/monitoring/shots/${shot.id}/link`, {
        method: "POST",
        body: grantId ? { grantId } : {},
      }),
    staleTime: 50_000,
    gcTime: 55_000,
    refetchOnWindowFocus: false,
  });
  if (link.error) return <p className="p-3 text-xs text-muted-foreground">{(link.error as Error).message}</p>;
  if (!link.data) return <div className="aspect-video animate-pulse bg-muted" />;
  // Signed, one-minute, private link to an encrypted image; next/image would cache it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={link.data.url} alt={alt} className="aspect-video w-full bg-muted object-contain" />;
}

function HourChart({ hours, timeZone }: { hours: MyActivityDTO["hours"]; timeZone: string }) {
  const t = useT();
  const f = useZonedFormat(timeZone);
  if (!hours.length) return <Empty icon={ActivityIcon}>{t("No activity recorded on this day.")}</Empty>;
  const parts = [
    { key: "activeMinutes", label: t("Active"), className: "bg-sky-600 dark:bg-sky-400" },
    { key: "idleMinutes", label: t("Idle"), className: "bg-slate-400 dark:bg-slate-500" },
    { key: "unsharedMinutes", label: t("Screen not shared"), className: "bg-amber-500 dark:bg-amber-400" },
  ] as const;
  return (
    <figure className="grid gap-2">
      <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground" aria-label={t("Legend")}>
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span className={`inline-block size-2.5 rounded-sm ${p.className}`} aria-hidden />
            {p.label}
          </li>
        ))}
      </ul>
      <table className="w-full text-sm">
        <caption className="sr-only">{t("Minutes per hour")}</caption>
        <thead className="sr-only">
          <tr>
            <th>{t("Hour")}</th>
            {parts.map((p) => (
              <th key={p.key}>{p.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hours.map((h) => (
            <tr key={h.hour} className="group">
              <th scope="row" className="w-16 py-0.5 pe-2 text-start text-xs font-normal text-muted-foreground tabular-nums">
                {f.time(h.hour)}
              </th>
              <td className="py-0.5" colSpan={parts.length}>
                <div
                  className="flex h-3 w-full gap-0.5 overflow-hidden rounded-sm bg-muted"
                  title={parts.map((p) => `${p.label}: ${h[p.key]} min`).join(" · ")}
                >
                  {parts.map((p) =>
                    h[p.key] > 0 ? (
                      <span key={p.key} className={p.className} style={{ width: `${(h[p.key] / 60) * 100}%` }} />
                    ) : null,
                  )}
                </div>
                <span className="sr-only">{parts.map((p) => `${p.label}: ${h[p.key]}`).join(", ")}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function ViewRecords({ rows, timeZone, showSubject }: { rows: ViewRecordDTO[]; timeZone: string; showSubject?: boolean }) {
  const t = useT();
  const f = useZonedFormat(timeZone);
  if (!rows.length) return <Empty>{t("Nobody has opened these screenshots.")}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 text-start font-medium">{t("Opened by")}</th>
            {showSubject ? <th className="py-1 text-start font-medium">{t("Whose")}</th> : null}
            <th className="py-1 text-start font-medium">{t("Reason")}</th>
            <th className="py-1 text-start font-medium">{t("Days covered")}</th>
            <th className="py-1 text-start font-medium">{t("When")}</th>
            <th className="py-1 text-start font-medium">{t("Screenshots opened")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => (
            <tr key={v.grantId} className="border-t align-top">
              <td className="py-1.5">{v.viewer}</td>
              {showSubject ? <td className="py-1.5">{v.subject}</td> : null}
              <td className="py-1.5">
                <span className="font-medium">{t(RAW_ACCESS_REASON_LABEL[v.reason])}</span>
                <span className="block text-xs text-muted-foreground">{v.details}</span>
              </td>
              <td className="py-1.5">{v.from === v.to ? v.from : `${v.from} – ${v.to}`}</td>
              <td className="py-1.5">{f.dateTime(v.at)}</td>
              <td className="py-1.5 tabular-nums">{v.screenshotsOpened}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MyActivity({ slug }: { slug: string }) {
  const t = useT();
  const m = useMonitoring();
  const [day, setDay] = useState("");
  const q = useQuery({
    queryKey: keys.ops(slug, "monitoring", "me", day),
    queryFn: () => api<MyActivityDTO>(`/api/w/${slug}/monitoring/me${day ? `?day=${day}` : ""}`),
  });
  const d = q.data;
  const tz = d?.timeZone ?? "UTC";
  const f = useZonedFormat(tz);
  const [open, setOpen] = useState<ActivityShotDTO | null>(null);
  const s = m?.state;

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("Monitoring and your consent")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          {!s ? (
            <p className="text-muted-foreground">{t("Loading…")}</p>
          ) : !s.monitored ? (
            <p>{t("Activity monitoring does not apply to you. Nothing is captured.")}</p>
          ) : (
            <>
              <p>
                {t("Your decision: {state}", { state: t(CONSENT_LABEL[s.consent]) })}
                {s.consentAt ? ` · ${f.dateTime(s.consentAt)}` : ""}
              </p>
              <p className="text-muted-foreground">
                {s.capturing
                  ? m?.sharing
                    ? t("Capturing now. You can see every screenshot below.")
                    : t("Clocked in, but your screen is not shared, so no screenshots are taken.")
                  : t("Not capturing now.")}
              </p>
              <div>
                <Button variant="outline" onClick={() => m?.openTerms()}>
                  {s.consent === "agreed" ? t("Read the terms or withdraw") : t("Read the terms and decide")}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="activity-day">{t("Day")}</Label>
          <Input
            id="activity-day"
            type="date"
            value={day || d?.day || ""}
            onChange={(e) => setDay(e.target.value)}
            className="w-44"
            max={todayIn(tz)}
          />
        </div>
      </div>

      {d ? (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                [t("Active"), minutes(d.activeMinutes)],
                [t("Idle"), minutes(d.idleMinutes)],
                [t("Screen not shared"), minutes(d.unsharedMinutes)],
                [t("Active share"), d.score === null ? "—" : `${d.score}%`],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="rounded-md border p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>

          <Card>
            <CardHeader>
              <CardTitle>{t("Hour by hour")}</CardTitle>
            </CardHeader>
            <CardContent>
              <HourChart hours={d.hours} timeZone={tz} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("My screenshots ({n})", { n: d.shots.length })}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                {t("Screenshots are deleted automatically after {n} days.", { n: d.retentionDays })}
              </p>
              {d.shots.length ? (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t("My screenshots")}>
                  {d.shots.map((shot) => (
                    <li key={shot.id} className="overflow-hidden rounded-md border">
                      <button type="button" className="block w-full text-start" onClick={() => setOpen(shot)}>
                        <ShotImage slug={slug} shot={shot} alt={t("Screenshot at {time}", { time: f.time(shot.capturedAt) })} />
                        <span className="flex items-center justify-between gap-2 px-2 py-1 text-xs">
                          <span className="font-medium tabular-nums">{f.time(shot.capturedAt)}</span>
                          <span className="text-muted-foreground">
                            {t("Deleted in {n} days", { n: daysLeft(shot.deleteAfter) })}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>{t("No screenshots on this day.")}</Empty>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("Who opened my screenshots")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ViewRecords rows={d.viewedBy} timeZone={tz} />
            </CardContent>
          </Card>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{q.error ? (q.error as Error).message : t("Loading…")}</p>
      )}

      <Dialog open={!!open} onOpenChange={(o) => (o ? undefined : setOpen(null))}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{open ? t("Screenshot at {time}", { time: f.dateTime(open.capturedAt) }) : ""}</DialogTitle>
            <DialogDescription>{open ? t("Deleted in {n} days", { n: daysLeft(open.deleteAfter) }) : ""}</DialogDescription>
          </DialogHeader>
          {open ? <ShotImage slug={slug} shot={open} alt={t("Screenshot")} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Team activity (leads and admins: summaries; screenshots only through a stated reason) ────────

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function TeamActivity({ slug, teams, timeZone }: { slug: string; teams: Option[]; timeZone: string }) {
  const t = useT();
  const today = todayIn(timeZone);
  const [from, setFrom] = useState(() => addDays(today, -6));
  const [to, setTo] = useState(today);
  const [teamId, setTeamId] = useState("");
  const report = useQuery({
    queryKey: keys.ops(slug, "monitoring", "report", from, to, teamId),
    queryFn: () =>
      api<ActivityReportRowDTO[]>(`/api/w/${slug}/monitoring/report?from=${from}&to=${to}${teamId ? `&teamId=${teamId}` : ""}`),
  });
  const consents = useQuery({
    queryKey: keys.ops(slug, "monitoring", "consents"),
    queryFn: () => api<ConsentRowDTO[]>(`/api/w/${slug}/monitoring/consents`),
  });
  const log = useQuery({
    queryKey: keys.ops(slug, "monitoring", "access-log"),
    queryFn: () => api<ViewRecordDTO[]>(`/api/w/${slug}/monitoring/access`),
  });
  const rows = report.data ?? [];

  return (
    <section aria-labelledby="team-activity-title" className="grid gap-4">
      <h3 id="team-activity-title" className="sr-only">
        {t("Team activity")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t("Totals only. Screenshots can be opened only for a stated reason, and the person sees every view.")}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="ta-from">{t("From")}</Label>
          <Input id="ta-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ta-to">{t("To")}</Label>
          <Input id="ta-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ta-team">{t("Team")}</Label>
          <NativeSelect id="ta-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">{t("Everyone I manage")}</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {report.error ? <p className="text-sm text-destructive">{(report.error as Error).message}</p> : null}
      {rows.length ? (
        <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
          <table className="data-table zebra w-full text-sm whitespace-nowrap">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-start font-medium">{t("Name")}</th>
                <th className="p-2 text-start font-medium">{t("Consent")}</th>
                <th className="p-2 text-end font-medium">{t("Worked")}</th>
                <th className="p-2 text-end font-medium">{t("Active")}</th>
                <th className="p-2 text-end font-medium">{t("Idle")}</th>
                <th className="p-2 text-end font-medium">{t("Screen not shared")}</th>
                <th className="p-2 text-end font-medium">{t("Active share")}</th>
                <th className="p-2 text-end font-medium">{t("Late days")}</th>
                <th className="p-2 text-end font-medium">{t("Breaks over limit")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId} className="border-t">
                  <td className="p-2 font-medium">{r.name}</td>
                  <td className="p-2">
                    <Badge variant={r.consent === "declined" || r.consent === "withdrawn" ? "destructive" : "outline"}>
                      {t(CONSENT_LABEL[r.consent])}
                    </Badge>
                  </td>
                  <td className="p-2 text-end tabular-nums">{minutes(r.workedMinutes)}</td>
                  <td className="p-2 text-end tabular-nums">{minutes(r.activeMinutes)}</td>
                  <td className="p-2 text-end tabular-nums">{minutes(r.idleMinutes)}</td>
                  <td className="p-2 text-end tabular-nums">{minutes(r.unsharedMinutes)}</td>
                  <td className="p-2 text-end tabular-nums">{r.score === null ? "—" : `${r.score}%`}</td>
                  <td className="p-2 text-end tabular-nums">{r.lateDays}</td>
                  <td className="p-2 text-end tabular-nums">{r.breaksOverLimit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{report.isLoading ? t("Loading…") : t("Nobody to show for these dates.")}</Empty>
      )}

      <RawAccess slug={slug} people={rows.map((r) => ({ id: r.userId, name: r.name }))} timeZone={timeZone} from={from} to={to} />

      <Card>
        <CardHeader>
          <CardTitle>{t("Consent status")}</CardTitle>
        </CardHeader>
        <CardContent>
          {consents.data?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">{t("Name")}</th>
                    <th className="py-1 text-start font-medium">{t("Consent")}</th>
                    <th className="py-1 text-start font-medium">{t("When")}</th>
                  </tr>
                </thead>
                <tbody>
                  {consents.data.map((c) => (
                    <tr key={c.userId} className="border-t">
                      <td className="py-1.5">{c.name}</td>
                      <td className="py-1.5">{t(CONSENT_LABEL[c.consent])}</td>
                      <td className="py-1.5">{c.at ? new Date(c.at).toLocaleString() : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>{consents.isLoading ? t("Loading…") : t("Nobody is monitored.")}</Empty>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Screenshot access log")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ViewRecords rows={log.data ?? []} timeZone={timeZone} showSubject />
        </CardContent>
      </Card>
    </section>
  );
}

const REASONS = Object.keys(RAW_ACCESS_REASON_LABEL) as RawAccessReasonName[];

function RawAccess({
  slug,
  people,
  timeZone,
  from,
  to,
}: {
  slug: string;
  people: Option[];
  timeZone: string;
  from: string;
  to: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [subjectId, setSubjectId] = useState("");
  const [reason, setReason] = useState<RawAccessReasonName>("PERFORMANCE_REVIEW");
  const [details, setDetails] = useState("");
  const [viewing, setViewing] = useState<string | null>(null);
  const mine = useQuery({
    queryKey: keys.ops(slug, "monitoring", "access-mine"),
    queryFn: () => api<ViewRecordDTO[]>(`/api/w/${slug}/monitoring/access?scope=mine`),
  });
  const request = useMutation({
    mutationFn: () =>
      api<{ grantId: string }>(`/api/w/${slug}/monitoring/access`, {
        method: "POST",
        body: { subjectId, reason, details, from, to },
      }),
    onSuccess: (r) => {
      toast.success(t("Access opened for 24 hours. The person has been told."));
      setDetails("");
      setViewing(r.grantId);
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const active = (mine.data ?? []).filter((g) => Date.parse(g.expiresAt) > mine.dataUpdatedAt);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Open screenshots for a reason")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          {t(
            "Only when the policy allows it. Access lasts 24 hours and covers the dates above; the person is told who opened them, when and why.",
          )}
        </p>
        <form
          className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!subjectId) return toast.error(t("Choose a person."));
            request.mutate();
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="ra-person">{t("Person")}</Label>
            <NativeSelect id="ra-person" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">{t("Choose…")}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="ra-reason">{t("Reason")}</Label>
            <NativeSelect id="ra-reason" value={reason} onChange={(e) => setReason(e.target.value as RawAccessReasonName)}>
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(RAW_ACCESS_REASON_LABEL[r])}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="ra-details">{t("Explain why (the person will see this)")}</Label>
            <Input id="ra-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={request.isPending}>
              <EyeIcon /> {t("Open screenshots ({from} – {to})", { from, to })}
            </Button>
          </div>
        </form>
        {active.length ? (
          <div className="grid gap-2">
            <h3 className="text-sm font-semibold">{t("My open access")}</h3>
            <ul className="grid gap-1 text-sm">
              {active.map((g) => (
                <li key={g.grantId} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{g.subject}</span>
                  <span className="text-muted-foreground">
                    {t(RAW_ACCESS_REASON_LABEL[g.reason])} · {g.from} – {g.to}
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setViewing(g.grantId)}>
                    {t("View")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {viewing ? <GrantViewer slug={slug} grantId={viewing} timeZone={timeZone} onClose={() => setViewing(null)} /> : null}
      </CardContent>
    </Card>
  );
}

function GrantViewer({
  slug,
  grantId,
  timeZone,
  onClose,
}: {
  slug: string;
  grantId: string;
  timeZone: string;
  onClose: () => void;
}) {
  const t = useT();
  const f = useZonedFormat(timeZone);
  const shots = useQuery({
    queryKey: keys.ops(slug, "monitoring", "grant", grantId),
    queryFn: () => api<ActivityShotDTO[]>(`/api/w/${slug}/monitoring/access/${grantId}`),
  });
  const [shown, setShown] = useState<ActivityShotDTO | null>(null);
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("Screenshots in this access ({n})", { n: shots.data?.length ?? 0 })}</h3>
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("Each screenshot you open is recorded and shown to the person.")}</p>
      {shots.error ? <p className="text-sm text-destructive">{(shots.error as Error).message}</p> : null}
      {shots.data?.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {shots.data.map((s) => (
            <li key={s.id}>
              <Button size="sm" variant={shown?.id === s.id ? "secondary" : "outline"} onClick={() => setShown(s)}>
                {f.dateTime(s.capturedAt)}
              </Button>
            </li>
          ))}
        </ul>
      ) : shots.data ? (
        <Empty>{t("No screenshots in these dates.")}</Empty>
      ) : null}
      {shown ? (
        <ShotImage
          key={shown.id}
          slug={slug}
          shot={shown}
          grantId={grantId}
          alt={t("Screenshot at {time}", { time: f.dateTime(shown.capturedAt) })}
        />
      ) : null}
    </div>
  );
}

// ── Settings: monitoring policy (owner) and break types ──────────────────────────────────────────

const MONITORABLE_ROLES = [
  ["AGENT", msg("Agents")],
  ["TEAM_LEAD", msg("Team leads")],
  ["MANAGER", msg("Managers")],
  ["HOD", msg("Heads of department")],
  ["HR", msg("HR")],
  ["ADMIN", msg("Admins")],
] as const;

type PolicyView = MonitoringPolicyDTO & { canEdit: boolean; lockedRoles: string[]; canEditAdminAccess: boolean };

export function MonitoringSettings({ slug, canEditBreaks }: { slug: string; canEditBreaks: boolean }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <PolicyEditor slug={slug} />
      {canEditBreaks ? <BreakTypesEditor slug={slug} /> : null}
    </div>
  );
}

function PolicyEditor({ slug }: { slug: string }) {
  const t = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: keys.ops(slug, "monitoring", "policy"),
    queryFn: () => api<PolicyView>(`/api/w/${slug}/monitoring/policy`),
  });
  const [draft, setDraft] = useState<PolicyView | null>(null);
  const p = draft ?? q.data;
  const canEdit = q.data?.canEdit ?? false;
  const locked = new Set(q.data?.lockedRoles ?? []);
  const save = useMutation({
    mutationFn: (body: MonitoringPolicyDTO) =>
      api<MonitoringPolicyDTO>(`/api/w/${slug}/monitoring/policy`, {
        method: "PUT",
        body: {
          enabled: body.enabled,
          captureMinutes: body.captureMinutes,
          idleMinutes: body.idleMinutes,
          retentionDays: body.retentionDays,
          rawAccessLeads: body.rawAccessLeads,
          rawAccessAdmins: body.rawAccessAdmins,
          monitoredRoles: body.monitoredRoles,
        },
      }),
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") });
      toast.success(t("Monitoring policy saved."));
    },
    onError: (e) => toast.error((e as Error).message),
  });
  if (!p) return <p className="text-sm text-muted-foreground">{q.error ? (q.error as Error).message : t("Loading…")}</p>;
  const set = (patch: Partial<PolicyView>) => setDraft({ ...p, ...patch });
  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Monitoring policy")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(p);
          }}
        >
          {!canEdit ? (
            <p className="text-sm text-muted-foreground">{t("Only a Super Admin can change the policy.")}</p>
          ) : locked.size ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "Whether Admins and HR are monitored, and whether Admins may open screenshots, is set by a Super Admin or an Admin.",
              )}
            </p>
          ) : null}
          <fieldset disabled={!canEdit || save.isPending} className="grid gap-4">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={p.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
              {t("Monitoring is on")}
            </label>
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-sm font-medium">{t("Who is monitored (all locations)")}</legend>
              {MONITORABLE_ROLES.map(([role, label]) => (
                <label key={role} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={locked.has(role)}
                    checked={p.monitoredRoles.includes(role)}
                    onChange={(e) =>
                      set({
                        monitoredRoles: e.target.checked
                          ? [...p.monitoredRoles, role]
                          : p.monitoredRoles.filter((r) => r !== role),
                      })
                    }
                  />
                  {t(label)}
                </label>
              ))}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1">
                <Label htmlFor="mp-capture">{t("Screenshot every (minutes)")}</Label>
                <Input
                  id="mp-capture"
                  type="number"
                  min={5}
                  max={60}
                  value={p.captureMinutes}
                  onChange={(e) => set({ captureMinutes: num(e.target.value) })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="mp-idle">{t("Idle after (minutes)")}</Label>
                <Input
                  id="mp-idle"
                  type="number"
                  min={1}
                  max={60}
                  value={p.idleMinutes}
                  onChange={(e) => set({ idleMinutes: num(e.target.value) })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="mp-retention">{t("Keep screenshots (days)")}</Label>
                <Input
                  id="mp-retention"
                  type="number"
                  min={1}
                  max={365}
                  value={p.retentionDays}
                  onChange={(e) => set({ retentionDays: num(e.target.value) })}
                />
              </div>
            </div>
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-sm font-medium">{t("Who may open screenshots, with a stated reason")}</legend>
              <p className="text-xs text-muted-foreground">{t("A Super Admin always can. Every view is shown to the person.")}</p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!p.canEditAdminAccess}
                  checked={p.rawAccessAdmins}
                  onChange={(e) => set({ rawAccessAdmins: e.target.checked })}
                />
                {t("Admins")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={p.rawAccessLeads} onChange={(e) => set({ rawAccessLeads: e.target.checked })} />
                {t("Team leads and managers (for their own people)")}
              </label>
            </fieldset>
            <p className="text-xs text-muted-foreground">
              {t(
                "Changing what is captured, how long it is kept or who may open it asks everyone to agree again. Terms version {v}.",
                {
                  v: p.termsVersion,
                },
              )}
            </p>
          </fieldset>
          {canEdit ? (
            <div className="flex gap-2">
              <Button type="submit" disabled={!draft || save.isPending}>
                {t("Save policy")}
              </Button>
              {draft ? (
                <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                  {t("Cancel")}
                </Button>
              ) : null}
            </div>
          ) : null}
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">{t("Preview what people are asked to agree to")}</summary>
            <div className="mt-2">
              <TermsList policy={p} />
            </div>
          </details>
        </form>
      </CardContent>
    </Card>
  );
}

function BreakTypesEditor({ slug }: { slug: string }) {
  const t = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: keys.ops(slug, "attendance", "break-types"),
    queryFn: () => api<BreakTypeDTO[]>(`/api/w/${slug}/attendance/break-types`),
  });
  const [name, setName] = useState("");
  const [paid, setPaid] = useState(false);
  const [max, setMax] = useState(15);
  const done = (data: BreakTypeDTO[]) => {
    qc.setQueryData(keys.ops(slug, "attendance", "break-types"), data);
    void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance", "me") });
  };
  const add = useMutation({
    mutationFn: () =>
      api<BreakTypeDTO[]>(`/api/w/${slug}/attendance/break-types`, { method: "POST", body: { name, paid, maxMinutes: max } }),
    onSuccess: (data) => {
      done(data);
      setName("");
      toast.success(t("Break type added."));
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const update = useMutation({
    mutationFn: (b: BreakTypeDTO) =>
      api<BreakTypeDTO[]>(`/api/w/${slug}/attendance/break-types/${b.id}`, {
        method: "PATCH",
        body: { name: b.name, paid: b.paid, maxMinutes: b.maxMinutes },
      }),
    onSuccess: done,
    onError: (e) => toast.error((e as Error).message),
  });
  const archive = useMutation({
    mutationFn: (id: string) => api<BreakTypeDTO[]>(`/api/w/${slug}/attendance/break-types/${id}`, { method: "DELETE" }),
    onSuccess: done,
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Break types")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          {t("Paid breaks count as working time in the payroll export. Nothing is captured during any break.")}
        </p>
        {q.data?.length ? (
          <ul className="grid gap-2">
            {q.data.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-28 flex-1 font-medium">{b.name}</span>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={b.paid}
                    onChange={(e) => update.mutate({ ...b, paid: e.target.checked })}
                    aria-label={t("{name} is paid", { name: b.name })}
                  />
                  {t("Paid")}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={240}
                  defaultValue={b.maxMinutes}
                  className="w-20"
                  aria-label={t("{name}: limit in minutes", { name: b.name })}
                  onBlur={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (v && v !== b.maxMinutes) update.mutate({ ...b, maxMinutes: v });
                  }}
                />
                <span className="text-muted-foreground">{t("min")}</span>
                <ConfirmButton
                  label={<ArchiveIcon />}
                  ariaLabel={t("Remove {name}", { name: b.name })}
                  destructive
                  title={t("Remove {name}?", { name: b.name })}
                  description={t("Past breaks keep their type. People can no longer choose it.")}
                  confirmLabel={t("Remove")}
                  onConfirm={() => archive.mutateAsync(b.id).then(() => undefined)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>{q.isLoading ? t("Loading…") : t("No break types.")}</Empty>
        )}
        <form
          className="flex flex-wrap items-end gap-2 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor="bt-name">{t("Name")}</Label>
            <Input id="bt-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="w-40" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="bt-max">{t("Limit (minutes)")}</Label>
            <Input
              id="bt-max"
              type="number"
              min={1}
              max={240}
              value={max}
              onChange={(e) => setMax(Math.round(Number(e.target.value) || 0))}
              className="w-24"
            />
          </div>
          <label className="flex items-center gap-1 pb-2 text-sm">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            {t("Paid")}
          </label>
          <Button type="submit" variant="outline" disabled={add.isPending || !name.trim()}>
            <PlusIcon /> {t("Add break type")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
