"use client";

/**
 * Shows a system notification. Uses the service worker where available (required on Android,
 * and clicks then focus the app even after a reload); falls back to the page Notification API.
 */
export async function showDesktopNotification(
  n: { title: string; body: string; tag: string; url: string; requireInteraction?: boolean },
  onClick?: (url: string) => void,
): Promise<void> {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;
  const options: NotificationOptions = {
    body: n.body,
    tag: n.tag,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-72.png",
    data: { url: n.url },
    // Stays on screen until the person acts on it (reminders).
    requireInteraction: n.requireInteraction ?? false,
  };
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
    if (reg?.active) {
      await reg.showNotification(n.title, options);
      return;
    }
  } catch {
    // Fall through to the page API.
  }
  const note = new Notification(n.title, options);
  note.onclick = () => {
    window.focus();
    onClick?.(n.url);
    note.close();
  };
}
