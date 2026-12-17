/* TeamHub service worker: background push notifications and an offline page.
   Chat data is never cached here; the app loads it live over the network. */
const OFFLINE_CACHE = "teamhub-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, "/icon.svg"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((n) => n.startsWith("teamhub-") && n !== OFFLINE_CACHE).map((n) => caches.delete(n))),
      )
      .then(() => self.clients.claim()),
  );
});

// Page loads go to the network; when it is unreachable, show the offline page.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.mode !== "navigate") return;
  event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE })));
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "TeamHub", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "New message";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // Someone is looking at the app right now; the page shows its own alert.
      if (windows.some((w) => w.visibilityState === "visible" && w.focused)) return;
      return self.registration.showNotification(title, {
        body: data.body || "",
        tag:
          data.conversationId ||
          (data.kind === "reminder" ? `reminder:${data.url || ""}` : data.kind === "shift" ? "shift" : undefined),
        renotify: Boolean(data.conversationId),
        // Reminders stay on screen until the person acts on them.
        requireInteraction: data.kind === "reminder" || data.kind === "shift",
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-72.png",
        data: { url: data.url || "/" },
      });
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const same = windows.find((w) => w.url === url) || windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (same) return same.focus().then((w) => (w && w.url !== url && "navigate" in w ? w.navigate(url) : w));
      return self.clients.openWindow(url);
    }),
  );
});
