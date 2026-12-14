"use client";

import { BellOffIcon, BellRingIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { useT } from "@/lib/i18n/client";
import { showDesktopNotification } from "@/lib/notify/desktop";
import { currentPushSubscription, enablePush, pushSupported } from "@/lib/notify/push";

const DISMISSED = "teamhub:notify-prompt-dismissed";
const ASK_AGAIN_MS = 7 * 24 * 3600_000;

type State = "hidden" | "ask" | "blocked";

function dismissedRecently(): boolean {
  const at = Number(localStorage.getItem(DISMISSED) ?? 0);
  return Date.now() - at < ASK_AGAIN_MS;
}

/** Subscribes this device to push when it is allowed but not yet subscribed. Quietly does nothing otherwise. */
async function ensurePush(slug: string) {
  if (!pushSupported() || (await currentPushSubscription())) return;
  await enablePush(slug).catch(() => undefined);
}

/**
 * Asks once (and again a week after "Not now") to turn on notifications, so messages and reminders pop up on screen
 * even when TeamHub is in the background. Where they are blocked, it says how to allow them.
 */
export function NotificationsPrompt({ slug }: { slug: string }) {
  const t = useT();
  const [state, setState] = useState<State>("hidden");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!("Notification" in window)) return;
    const permission = Notification.permission;
    if (permission === "granted") {
      void ensurePush(slug);
      return;
    }
    if (dismissedRecently()) return;
    // Read once on mount: permission lives in the browser, not in React state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(permission === "denied" ? "blocked" : "ask");
  }, [slug]);

  if (state === "hidden") return null;

  const dismiss = () => {
    localStorage.setItem(DISMISSED, String(Date.now()));
    setState("hidden");
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      try {
        await enablePush(slug);
      } catch {
        // No push on this server or browser: on-screen notifications while TeamHub is open still work.
        await Notification.requestPermission();
      }
      if (Notification.permission !== "granted") {
        setState("blocked");
        return;
      }
      await api(`/api/w/${slug}/me/prefs`, { method: "PATCH", body: { desktop: true } }).catch(() => undefined);
      setState("hidden");
      toast.success(t("Notifications are on"));
      void showDesktopNotification({
        title: t("Notifications are on"),
        body: t("You will see new messages and reminders here."),
        tag: "notify-on",
        url: `/w/${slug}`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label={t("Notifications")}
      data-testid="notify-prompt"
      className="flex items-center gap-3 border-b bg-primary/8 px-4 py-2 text-sm"
    >
      {state === "ask" ? (
        <>
          <BellRingIcon className="size-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 flex-1">
            {t(
              "Turn on notifications to see new messages and reminders pop up on screen, even when TeamHub is in the background.",
            )}
          </p>
          <Button size="sm" onClick={turnOn} disabled={busy}>
            {t("Turn on")}
          </Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>
            {t("Not now")}
          </Button>
        </>
      ) : (
        <>
          <BellOffIcon className="size-4 shrink-0 text-warning" aria-hidden />
          <p className="min-w-0 flex-1">
            {t(
              "Notifications are blocked in this browser. Click the lock icon in the address bar, allow Notifications, then reload the page.",
            )}
          </p>
          <Button size="icon-sm" variant="ghost" aria-label={t("Dismiss")} onClick={dismiss}>
            <XIcon />
          </Button>
        </>
      )}
    </div>
  );
}
