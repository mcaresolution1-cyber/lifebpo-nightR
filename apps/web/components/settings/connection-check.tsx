"use client";

import { CheckCircle2Icon, CircleAlertIcon, CircleXIcon, CopyIcon, Loader2Icon, RefreshCwIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useChat } from "@/lib/chat/realtime-provider";
import { useConnection, useOutbox } from "@/lib/chat/stores";
import { useT } from "@/lib/i18n/client";
import { showDesktopNotification } from "@/lib/notify/desktop";
import { currentPushSubscription } from "@/lib/notify/push";
import { playSound } from "@/lib/notify/sounds";

type Level = "ok" | "warn" | "fail" | "pending";

interface Check {
  id: string;
  label: string;
  level: Level;
  detail: string;
  fix?: string;
}

const ICON: Record<Level, ReactNode> = {
  ok: <CheckCircle2Icon className="size-5 text-success" aria-hidden />,
  warn: <CircleAlertIcon className="size-5 text-warning" aria-hidden />,
  fail: <CircleXIcon className="size-5 text-destructive" aria-hidden />,
  pending: <Loader2Icon className="size-5 animate-spin text-muted-foreground" aria-hidden />,
};

/** Times a round trip over the socket using an acknowledged request. */
function socketRtt(socket: ReturnType<typeof useChat>["socket"]): Promise<number | null> {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve(null);
    const start = performance.now();
    socket.timeout(5_000).emit("presence:query", { userIds: [] }, (err: Error | null) => {
      resolve(err ? null : Math.round(performance.now() - start));
    });
  });
}

export function ConnectionCheck() {
  const t = useT();
  const { socket, flushOutbox } = useChat();
  const connection = useConnection((s) => s.state);
  const queued = useOutbox((s) => s.items.filter((i) => i.status !== "failed").length);
  const failed = useOutbox((s) => s.items.filter((i) => i.status === "failed").length);
  const [checks, setChecks] = useState<Check[]>([]);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    const out: Check[] = [];

    const online = navigator.onLine;
    out.push({
      id: "network",
      label: t("Internet"),
      level: online ? "ok" : "fail",
      detail: online ? t("This device reports a network connection.") : t("This device is offline."),
      fix: online ? undefined : t("Check Wi-Fi or cable, then try again."),
    });

    let skewMs: number | null = null;
    try {
      const start = performance.now();
      const res = await fetch("/api/health", { cache: "no-store" });
      const rtt = Math.round(performance.now() - start);
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; time?: string };
      if (body.time) skewMs = Date.now() - rtt / 2 - new Date(body.time).getTime();
      out.push({
        id: "server",
        label: t("App server"),
        level: res.ok && body.ok ? (rtt > 1500 ? "warn" : "ok") : "fail",
        detail:
          res.ok && body.ok
            ? t("Reachable in {ms} ms.", { ms: rtt })
            : t("The server answered with status {status}.", { status: res.status }),
        fix:
          res.ok && body.ok
            ? rtt > 1500
              ? t("The connection is slow. Messages still arrive, but later.")
              : undefined
            : t("The server or its database is down. Tell your admin."),
      });
    } catch {
      out.push({
        id: "server",
        label: t("App server"),
        level: "fail",
        detail: t("Could not reach the server."),
        fix: t("A firewall, VPN or proxy may be blocking the site."),
      });
    }

    const rtt = await socketRtt(socket);
    const transport = socket?.io.engine?.transport?.name;
    out.push({
      id: "realtime",
      label: t("Live updates"),
      level: rtt === null ? "fail" : transport === "websocket" && rtt < 1000 ? "ok" : "warn",
      detail:
        rtt === null
          ? t("Not connected. New messages appear only after a reload.")
          : t("Connected over {transport}; round trip {ms} ms.", { transport: transport ?? "?", ms: rtt }),
      fix:
        rtt === null
          ? t("Your network may block WebSockets. Try another network or ask IT to allow this site.")
          : transport !== "websocket"
            ? t("Using the slower fallback because WebSockets are blocked on this network.")
            : undefined,
    });

    if (skewMs !== null) {
      const off = Math.abs(skewMs) / 1000;
      out.push({
        id: "clock",
        label: t("Device clock"),
        level: off > 120 ? "fail" : off > 30 ? "warn" : "ok",
        detail: off < 2 ? t("In sync with the server.") : t("{s} seconds off from the server.", { s: Math.round(off) }),
        fix:
          off > 30 ? t("Turn on automatic date and time in your device settings. A wrong clock can break sign-in.") : undefined,
      });
    }

    const perm = "Notification" in window ? Notification.permission : "unsupported";
    out.push({
      id: "notifications",
      label: t("Notification permission"),
      level: perm === "granted" ? "ok" : perm === "default" ? "warn" : "fail",
      detail:
        perm === "granted"
          ? t("Allowed.")
          : perm === "default"
            ? t("Not asked yet.")
            : perm === "denied"
              ? t("Blocked in this browser.")
              : t("This browser does not support notifications."),
      fix:
        perm === "denied"
          ? t("Open the site settings (the icon left of the address) and allow notifications.")
          : perm === "default"
            ? t("Turn on desktop notifications in Profile and preferences.")
            : undefined,
    });

    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
    const sub = await currentPushSubscription().catch(() => null);
    out.push({
      id: "push",
      label: t("Background notifications"),
      level: reg?.active ? (sub ? "ok" : "warn") : "warn",
      detail: !reg?.active
        ? t("The app's service worker is not running.")
        : sub
          ? t("This device is subscribed to push notifications.")
          : t("This device is not subscribed, so alerts stop when the app is closed."),
      fix: !reg?.active
        ? t("Reload the page. Private windows and some browsers do not allow service workers.")
        : sub
          ? undefined
          : t("Turn on push notifications in Profile and preferences."),
    });

    setChecks(out);
    setRunning(false);
  }, [socket, t]);

  useEffect(() => {
    // Run on open, and again whenever live updates connect or drop, so the results match what the app sees.
    // The checks touch only the browser and our own server.
    const id = setTimeout(() => void run(), 0);
    return () => clearTimeout(id);
  }, [run, connection]);

  const report = () =>
    [
      `Connection report ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
      `Live updates state: ${connection}`,
      `Unsent messages: ${queued} queued, ${failed} failed`,
      ...checks.map((c) => `[${c.level.toUpperCase()}] ${c.label}: ${c.detail}`),
    ].join("\n");

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void run()} disabled={running}>
          <RefreshCwIcon className={running ? "animate-spin" : undefined} /> {t("Run checks again")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!checks.length}
          onClick={() =>
            void navigator.clipboard.writeText(report()).then(
              () => toast.success(t("Report copied")),
              () => toast.error(t("Could not copy.")),
            )
          }
        >
          <CopyIcon /> {t("Copy report")}
        </Button>
      </div>

      <ul className="grid gap-2" aria-live="polite" aria-busy={running}>
        {(checks.length ? checks : [{ id: "loading", label: t("Running checks…"), level: "pending" as Level, detail: "" }]).map(
          (c) => (
            <li key={c.id} className="flex gap-3 rounded-lg border p-3">
              {ICON[c.level]}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {c.label}
                  <span className="sr-only">
                    : {c.level === "ok" ? t("OK") : c.level === "warn" ? t("Warning") : c.level === "fail" ? t("Problem") : ""}
                  </span>
                </p>
                {c.detail ? <p className="text-sm text-muted-foreground">{c.detail}</p> : null}
                {"fix" in c && c.fix ? <p className="mt-1 text-sm">{c.fix}</p> : null}
              </div>
            </li>
          ),
        )}
        <li className="flex gap-3 rounded-lg border p-3">
          {ICON[queued || failed ? "warn" : "ok"]}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{t("Unsent messages")}</p>
            <p className="text-sm text-muted-foreground">
              {queued || failed
                ? t("{queued} waiting to send, {failed} failed.", { queued, failed })
                : t("Everything you wrote has been sent.")}
            </p>
          </div>
          {queued ? (
            <Button type="button" size="sm" variant="outline" onClick={flushOutbox}>
              {t("Send now")}
            </Button>
          ) : null}
        </li>
      </ul>

      <section className="grid gap-2 rounded-lg border p-3" aria-labelledby="try-h">
        <h3 id="try-h" className="text-sm font-medium">
          {t("Try your alerts")}
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => playSound("chime", { force: true })}>
            {t("Play a sound")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={async () => {
              if (!("Notification" in window)) return toast.error(t("This browser does not support notifications."));
              if (Notification.permission === "default") await Notification.requestPermission();
              if (Notification.permission !== "granted")
                return toast.error(t("Notifications are blocked for this site in your browser settings."));
              await showDesktopNotification({
                title: t("Test notification"),
                body: t("Desktop notifications work on this device."),
                tag: "test",
                url: window.location.pathname,
              });
            }}
          >
            {t("Show a test notification")}
          </Button>
        </div>
      </section>
    </div>
  );
}
