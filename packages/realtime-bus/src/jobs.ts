import { FILE_QUEUE, type FileJobQueue, NOTIFY_QUEUE, type NotifyQueue } from "@teamhub/core";
import { Queue } from "bullmq";
import { Redis } from "ioredis";

export interface FileJobData {
  attachmentId: string;
}

/** BullMQ connections must not cap retries per request (workers block on Redis). */
export function bullConnection(redisUrl: string) {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

export const FILE_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: 1_000,
  removeOnFail: 5_000,
} as const;

/** Producer used by the web app to hand uploads to the worker. */
export function createFileJobQueue(redisUrl: string): { queue: FileJobQueue; close: () => Promise<void> } {
  const connection = bullConnection(redisUrl);
  connection.on("error", (e) => console.error("[jobs] redis error:", e.message));
  const q = new Queue<FileJobData>(FILE_QUEUE, { connection });
  return {
    queue: {
      async processAttachment(attachmentId) {
        // jobId de-duplicates: an attachment is processed once even if enqueued twice.
        await q.add("process", { attachmentId }, { ...FILE_JOB_OPTIONS, jobId: attachmentId });
      },
    },
    close: async () => {
      await q.close();
      connection.disconnect();
    },
  };
}

export interface NotifyJobData {
  messageId: string;
}

/** Producer for message notifications (web app and realtime service; the worker consumes). */
export function createNotifyQueue(redisUrl: string): { queue: NotifyQueue; close: () => Promise<void> } {
  const connection = bullConnection(redisUrl);
  connection.on("error", (e) => console.error("[jobs] redis error:", e.message));
  const q = new Queue<NotifyJobData>(NOTIFY_QUEUE, { connection });
  return {
    queue: {
      async messageCreated(messageId) {
        await q.add(
          "message",
          { messageId },
          {
            jobId: messageId,
            attempts: 3,
            backoff: { type: "exponential", delay: 2_000 },
            removeOnComplete: 1_000,
            removeOnFail: 5_000,
          },
        );
      },
    },
    close: async () => {
      await q.close();
      connection.disconnect();
    },
  };
}

/** Same key layout as the realtime service's presence: a user is online while a connection entry is unexpired. */
export async function onlineUserIds(redis: Redis, userIds: string[]): Promise<Set<string>> {
  const now = Date.now();
  const counts = await Promise.all(userIds.map((id) => redis.zcount(`presence:conns:${id}`, now, "+inf")));
  return new Set(userIds.filter((_, i) => (counts[i] ?? 0) > 0));
}
