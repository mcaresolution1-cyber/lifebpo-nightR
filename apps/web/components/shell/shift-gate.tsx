"use client";

import type { ShiftGateDTO } from "@teamhub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClockIcon, LockIcon, LogInIcon, LogOutIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useZonedFormat } from "@/components/ops/common";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";

export const SHIFT_LOCKED_EVENT = "teamhub:shift-locked";

/** Closes the shift system notifications (Web Push or desktop) once they no longer apply. */
async function closeShiftNotifications() {
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
    for (const n of (await reg?.getNotifications({ tag: "shift" })) ?? []) n.close();
  } catch {
    // Nothing to close.
  }
}

/**
 * The shift check-in prompt and the post-shift lock, around the whole workspace app.
 * - While my rostered shift has started and I have not checked in: a prompt with a Check in button.
 * - An hour after my shift ended, if I am still checked in: a full-screen lock (nothing else renders behind it;
 *   the server refuses every other request too). Checking out, or HR or an admin giving more time, lifts it.
 */
export function ShiftGate({
  slug,
  timeZone,
  initial,
  children,
}: {
  slug: string;
  timeZone: string;
  initial: ShiftGateDTO;
  children: ReactNode;
}) {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const f = useZonedFormat(timeZone);
  const key = keys.ops(slug, "attendance", "gate");
  const gate = useQuery({
    queryKey: key,
    queryFn: () => api<ShiftGateDTO>(`/api/w/${slug}/attendance/gate`),
    initialData: initial,
    // Locks and shift starts happen on the clock, so check every minute as well as on attendance changes.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  // Any request the server refused with 423 Locked: re-check at once.
  useEffect(() => {
    const onLocked = () => void qc.invalidateQueries({ queryKey: key });
    window.addEventListener(SHIFT_LOCKED_EVENT, onLocked);
    return () => window.removeEventListener(SHIFT_LOCKED_EVENT, onLocked);
  }, [qc, key]);

  const act = useMutation({
    mutationFn: (action: "check_in" | "check_out") => api(`/api/w/${slug}/attendance/me`, { method: "POST", body: { action } }),
    onSuccess: (_d, action) => {
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") });
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") });
      toast.success(action === "check_in" ? t("Checked in.") : t("Checked out."));
      if (action === "check_out") router.refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const { checkIn, lock } = gate.data;
  // Checked in (here or on another device): the reminders go away.
  const prompted = useRef(!!checkIn);
  useEffect(() => {
    if (checkIn) prompted.current = true;
    else if (prompted.current) {
      prompted.current = false;
      toast.dismiss("shift-notice");
      void closeShiftNotifications();
    }
  }, [checkIn]);
  // Unlocked by HR or an admin while the lock screen was up: render the app again from the server.
  const wasLocked = useRef(!!lock?.locked);
  useEffect(() => {
    if (lock?.locked) wasLocked.current = true;
    else if (wasLocked.current) {
      wasLocked.current = false;
      router.refresh();
    }
  }, [lock?.locked, router]);

  if (lock?.locked)
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="shift-lock-title"
        aria-describedby="shift-lock-body"
        data-testid="shift-lock"
        className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-6"
      >
        <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-card">
          <div className="mb-5 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-danger/10 text-danger">
              <LockIcon className="size-5" aria-hidden />
            </span>
            <h1 id="shift-lock-title" className="text-base font-semibold">
              {t("Access is locked")}
            </h1>
          </div>
          <p id="shift-lock-body" className="text-sm">
            {t("Your shift ended at {time}. Access is locked. Contact HR/your admin if you need more time.", {
              time: f.time(lock.shiftEnd),
            })}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">{t("You are still checked in. Check out to finish your shift.")}</p>
          <div className="mt-5 grid gap-2">
            <Button onClick={() => act.mutate("check_out")} disabled={act.isPending}>
              <LogOutIcon /> {t("Check out")}
            </Button>
            <Button
              variant="ghost"
              onClick={async () => {
                await authClient.signOut();
                router.replace("/login");
                router.refresh();
              }}
            >
              {t("Sign out")}
            </Button>
          </div>
        </div>
      </div>
    );

  return <>{children}</>;
}

/**
 * The check-in prompt, as a bar above the page (not over it), while my rostered shift has started and I have not
 * checked in. Shares the shift gate's data.
 */
export function CheckInBar({ slug, timeZone }: { slug: string; timeZone: string }) {
  const t = useT();
  const qc = useQueryClient();
  const f = useZonedFormat(timeZone);
  const gate = useQuery({
    queryKey: keys.ops(slug, "attendance", "gate"),
    queryFn: () => api<ShiftGateDTO>(`/api/w/${slug}/attendance/gate`),
  });
  const act = useMutation({
    mutationFn: () => api(`/api/w/${slug}/attendance/me`, { method: "POST", body: { action: "check_in" } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") });
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") });
      toast.success(t("Checked in."));
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const checkIn = gate.data?.checkIn;
  if (!checkIn) return null;
  return (
    <div
      role="alert"
      data-testid="checkin-prompt"
      data-late={checkIn.late ? "true" : "false"}
      className={
        checkIn.late
          ? "flex items-center gap-3 border-b bg-danger/10 px-4 py-2"
          : "flex items-center gap-3 border-b bg-warning/10 px-4 py-2"
      }
    >
      <span
        className={
          checkIn.late
            ? "flex size-9 shrink-0 items-center justify-center rounded-full bg-danger/10 text-danger"
            : "flex size-9 shrink-0 items-center justify-center rounded-full bg-warning/10 text-warning"
        }
      >
        <AlarmClockIcon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">
          {checkIn.late
            ? t("You have not checked in. Your shift started at {time}.", { time: f.time(checkIn.start) })
            : t("Your shift starts now — check in to access TeamHub.")}
        </p>
        <p className="text-xs text-muted-foreground">
          {checkIn.shiftName} · {f.time(checkIn.start)}–{f.time(checkIn.end)}
        </p>
      </div>
      <Button size="sm" onClick={() => act.mutate()} disabled={act.isPending}>
        <LogInIcon /> {t("Check in")}
      </Button>
    </div>
  );
}
