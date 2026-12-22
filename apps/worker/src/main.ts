import {
  deliverMessageNotifications,
  FILE_QUEUE,
  getStorage,
  liveKitRoomLister,
  reconcileCalls,
  NOTIFY_QUEUE,
  planMessageDeliveries,
  sendDelivery,
  WEBHOOK_QUEUE,
  runDueReminders,
  runShiftNotices,
  runEmailDigests,
  runOutbox,
  runViolationEmails,
  runRetention,
  deleteExpiredScreenshots,
  scanningEnabled,
  sendMail,
  setRealtimePublisher,
} from "@teamhub/core";
import {
  bullConnection,
  createEmitterPublisher,
  type FileJobData,
  type NotifyJobData,
  onlineUserIds,
} from "@teamhub/realtime-bus";
import { Queue, Worker } from "bullmq";
import { ClamdScanner } from "./clamd";
import { createWebPushSender } from "./notify";
import { markFailed, processAttachment } from "./process";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");

const bus = createEmitterPublisher(redisUrl);
setRealtimePublisher(bus.publisher);
const presenceRedis = bullConnection(redisUrl);
const closers: (() => Promise<unknown>)[] = [];

// ── Outgoing webhooks to bots ──
const WEBHOOK_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential", delay: 10_000 },
  removeOnComplete: 1_000,
  removeOnFail: 5_000,
} as const;
const webhooks = new Queue<{ deliveryId: string }>(WEBHOOK_QUEUE, { connection: bullConnection(redisUrl) });
const webhookWorker = new Worker<{ deliveryId: string }>(
  WEBHOOK_QUEUE,
  (job) => sendDelivery(job.data.deliveryId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1)),
  { connection: bullConnection(redisUrl), concurrency: Number(process.env.WEBHOOK_CONCURRENCY ?? 8) },
);
webhookWorker.on("failed", (job, err) =>
  console.error(`[worker] webhook ${job?.id} attempt ${job?.attemptsMade}: ${err.message}`),
);
closers.push(
  () => webhookWorker.close(),
  () => webhooks.close(),
);

// ── Notifications: in-app events, Web Push, email digests ──
const push = createWebPushSender();
const calls = liveKitRoomLister();
const notifyWorker = new Worker<NotifyJobData>(
  NOTIFY_QUEUE,
  async (job) => {
    const deps = { push, isOnline: (ids: string[]) => onlineUserIds(presenceRedis, ids) };
    if (job.name === "digest") return runEmailDigests((m) => sendMail(m, { kind: "digest" }));
    if (job.name === "reminders") return runDueReminders(deps);
    if (job.name === "calls") return calls ? reconcileCalls(calls) : 0;
    if (job.name === "retention") return runRetention();
    if (job.name === "screenshots") return deleteExpiredScreenshots();
    // Shift reminders are emailed when the workspace (or the server) has a mail server; sendMail skips otherwise.
    if (job.name === "shifts") return runShiftNotices({ ...deps, sendMail });
    if (job.name === "violations") return runViolationEmails();
    if (job.name === "outbox") return runOutbox();
    const sent = await deliverMessageNotifications(job.data.messageId, deps);
    // Bots that asked for new messages in this chat get a signed POST, retried with backoff.
    for (const id of await planMessageDeliveries(job.data.messageId))
      await webhooks.add("deliver", { deliveryId: id }, { jobId: id, ...WEBHOOK_JOB_OPTIONS });
    return sent;
  },
  { connection: bullConnection(redisUrl), concurrency: Number(process.env.NOTIFY_CONCURRENCY ?? 8) },
);
notifyWorker.on("failed", (job, err) => console.error(`[worker] notify ${job?.id}: ${err.message}`));
closers.push(() => notifyWorker.close());

// Digest check every 15 minutes (each person's hourly/daily schedule is tracked in the database).
const scheduler = new Queue(NOTIFY_QUEUE, { connection: bullConnection(redisUrl) });
await scheduler.upsertJobScheduler("email-digest", { every: 15 * 60_000 }, { name: "digest", data: { messageId: "" } });
// Reminders: due ones are checked every 20 seconds (several workers may run this safely).
await scheduler.upsertJobScheduler("reminders", { every: 20_000 }, { name: "reminders", data: { messageId: "" } });
// Calls: catch people who closed the tab without hanging up, and end empty or unanswered calls.
if (calls) await scheduler.upsertJobScheduler("calls", { every: 15_000 }, { name: "calls", data: { messageId: "" } });
else await scheduler.removeJobScheduler("calls");
// Retention: messages past each workspace's or channel's retention period are deleted nightly (03:15 Pakistan time).
await scheduler.upsertJobScheduler(
  "retention",
  { pattern: "15 3 * * *", tz: "Asia/Karachi" },
  { name: "retention", data: { messageId: "" } },
);
// Activity monitoring: screenshots past the workspace's retention period are deleted every hour.
await scheduler.upsertJobScheduler("screenshots", { every: 60 * 60_000 }, { name: "screenshots", data: { messageId: "" } });
// Shifts: "your shift starts now, check in" at shift start, and again once the grace time has passed.
await scheduler.upsertJobScheduler("shifts", { every: 60_000 }, { name: "shifts", data: { messageId: "" } });
// Attendance violations (late, no-show, breaks over the limit) are emailed once each.
await scheduler.upsertJobScheduler("violations", { every: 60_000 }, { name: "violations", data: { messageId: "" } });
// Email outbox: HR emails and violation notices, with retries.
await scheduler.upsertJobScheduler("outbox", { every: 15_000 }, { name: "outbox", data: { messageId: "" } });
closers.push(() => scheduler.close());
console.log(`[worker] calls ${calls ? "on" : "off (set LIVEKIT_*)"}`);
console.log(`[worker] notifications and reminders on (web push ${push ? "on" : "off: set VAPID keys"})`);

// ── Files: virus scanning and previews (only when file storage is configured) ──
const storage = getStorage();
if (storage) {
  const scanner = scanningEnabled()
    ? new ClamdScanner(process.env.CLAMAV_HOST ?? "localhost", Number(process.env.CLAMAV_PORT ?? 3310))
    : null;
  const fileWorker = new Worker<FileJobData>(
    FILE_QUEUE,
    (job) => processAttachment(job.data.attachmentId, { storage, scanner }),
    {
      connection: bullConnection(redisUrl),
      concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4),
    },
  );
  fileWorker.on("completed", (job, result) => console.log(`[worker] ${job.data.attachmentId}: ${String(result)}`));
  fileWorker.on("failed", (job, err) => {
    console.error(`[worker] ${job?.data.attachmentId} attempt ${job?.attemptsMade}: ${err.message}`);
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void markFailed(job.data.attachmentId);
  });
  closers.push(() => fileWorker.close());
  console.log(`[worker] processing "${FILE_QUEUE}" (scanning ${scanner ? "on" : "off"}, storage ${storage.driver})`);
} else {
  console.log("[worker] file storage is not configured (STORAGE_DRIVER / S3_BUCKET / LOCAL_STORAGE_DIR): uploads are off");
}
console.log("[worker] ready");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await Promise.all(closers.map((c) => c()));
    await bus.close();
    presenceRedis.disconnect();
    process.exit(0);
  });
}
