import type { PushSender } from "@teamhub/core";
import { sendNotification, setVapidDetails, WebPushError } from "web-push";

/**
 * Web Push through the browser vendors' push services, signed with our own VAPID keys
 * (no third-party notification service). Returns null when VAPID keys are not configured.
 */
export function createWebPushSender(env: NodeJS.ProcessEnv = process.env): PushSender | null {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  setVapidDetails(env.VAPID_SUBJECT || env.APP_URL || "mailto:admin@localhost", publicKey, privateKey);
  return async (target, payload) => {
    try {
      await sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
        TTL: 60 * 60, // drop if the device stays offline for an hour
        urgency: "high",
      });
      return "ok";
    } catch (e) {
      // 404 / 410: the browser unsubscribed or the subscription expired.
      if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) return "gone";
      throw e;
    }
  };
}
