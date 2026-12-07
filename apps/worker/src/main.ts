import { FILE_QUEUE, getStorage, scanningEnabled, setRealtimePublisher } from "@teamhub/core";
import { bullConnection, createEmitterPublisher, type FileJobData } from "@teamhub/realtime-bus";
import { Worker } from "bullmq";
import { ClamdScanner } from "./clamd";
import { markFailed, processAttachment } from "./process";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is not set");
const configured = getStorage();
if (!configured) {
  // Uploads are off without storage, so there is nothing to process. Exit cleanly (e.g. under `pnpm dev`).
  console.log("[worker] file storage is not configured (STORAGE_DRIVER / S3_BUCKET / LOCAL_STORAGE_DIR); nothing to do");
  process.exit(0);
}
const storage = configured;
const scanner = scanningEnabled()
  ? new ClamdScanner(process.env.CLAMAV_HOST ?? "localhost", Number(process.env.CLAMAV_PORT ?? 3310))
  : null;

const bus = createEmitterPublisher(redisUrl);
setRealtimePublisher(bus.publisher);

const worker = new Worker<FileJobData>(FILE_QUEUE, (job) => processAttachment(job.data.attachmentId, { storage, scanner }), {
  connection: bullConnection(redisUrl),
  concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4),
});
worker.on("completed", (job, result) => console.log(`[worker] ${job.data.attachmentId}: ${String(result)}`));
worker.on("failed", (job, err) => {
  console.error(`[worker] ${job?.data.attachmentId} attempt ${job?.attemptsMade}: ${err.message}`);
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void markFailed(job.data.attachmentId);
});
console.log(`[worker] processing "${FILE_QUEUE}" (scanning ${scanner ? "on" : "off"}, storage ${storage.driver})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await worker.close();
    await bus.close();
    process.exit(0);
  });
}
