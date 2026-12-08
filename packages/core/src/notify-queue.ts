/**
 * Hand-off of new messages to the worker, which decides who to notify (in-app, Web Push) off the request path.
 * The web app and the realtime service install a BullMQ-backed queue at startup.
 */
export interface NotifyQueue {
  messageCreated(messageId: string): Promise<void>;
}

export const NOTIFY_QUEUE = "notify";

const holder = globalThis as unknown as { __teamhubNotifyQueue?: NotifyQueue };

export function setNotifyQueue(queue: NotifyQueue | undefined) {
  holder.__teamhubNotifyQueue = queue;
}

export function notifyQueue(): NotifyQueue | undefined {
  return holder.__teamhubNotifyQueue;
}

/** Fire and forget: a failure to enqueue must never fail sending the message. */
export function queueMessageNotifications(messageId: string) {
  const q = holder.__teamhubNotifyQueue;
  if (!q) return;
  q.messageCreated(messageId).catch((e: unknown) =>
    console.error("[notify] could not queue notifications:", e instanceof Error ? e.message : e),
  );
}
