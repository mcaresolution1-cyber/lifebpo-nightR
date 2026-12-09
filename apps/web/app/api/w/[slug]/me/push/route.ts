import { deletePushSubscription, savePushSubscription, vapidPublicKey } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string };

/** The VAPID public key browsers subscribe with; null when push is not configured. */
export const GET = workspaceRoute<P>(async () => ({ publicKey: vapidPublicKey() }));

/** Body: the browser's PushSubscription JSON ({ endpoint, keys: { p256dh, auth } }). */
export const POST = workspaceRoute<P>(async ({ actor, body, request }) => {
  await savePushSubscription(actor.userId, body, request.headers.get("user-agent"));
  return { ok: true };
});

/** Body: { endpoint }. Removes this device's subscription. */
export const DELETE = workspaceRoute<P>(async ({ actor, body }) => {
  const endpoint = asObject(body).endpoint;
  if (typeof endpoint === "string") await deletePushSubscription(actor.userId, endpoint);
  return { ok: true };
});
