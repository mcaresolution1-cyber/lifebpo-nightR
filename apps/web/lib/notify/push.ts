"use client";

import { api } from "@/lib/chat/api-client";

/** The service worker registration, registering it if needed. Null where service workers are unavailable. */
export async function serviceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration("/");
  return existing ?? navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Asks for permission if needed, subscribes this browser and stores the subscription on the server. */
export async function enablePush(slug: string): Promise<void> {
  if (!pushSupported()) throw new Error("This browser does not support push notifications.");
  const { publicKey } = await api<{ publicKey: string | null }>(`/api/w/${slug}/me/push`);
  if (!publicKey) throw new Error("Push notifications are not set up on this server.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked for this site in your browser settings.");
  const reg = await serviceWorker();
  if (!reg) throw new Error("This browser does not support push notifications.");
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const key = urlBase64ToUint8Array(publicKey);
  // A subscription made with another server key cannot receive our messages.
  if (sub && sub.options.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey);
    if (old.length !== key.length || old.some((b, i) => b !== key[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api(`/api/w/${slug}/me/push`, { method: "POST", body: sub.toJSON() });
}

export async function disablePush(slug: string): Promise<void> {
  const sub = await currentPushSubscription();
  if (!sub) return;
  await api(`/api/w/${slug}/me/push`, { method: "DELETE", body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}
