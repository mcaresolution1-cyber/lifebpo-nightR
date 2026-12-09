/** Runs once per server start: connects core's realtime events to the socket service through Redis. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.warn(
      "[teamhub] REDIS_URL is not set: changes made through the web app will not be pushed to open sockets, and uploads cannot be scanned.",
    );
    return;
  }
  const [
    { setRealtimePublisher, setFileJobQueue, setNotifyQueue, setRateLimiter },
    { createEmitterPublisher, createFileJobQueue, createNotifyQueue, createRedisRateLimiter },
  ] = await Promise.all([import("@teamhub/core"), import("@teamhub/realtime-bus")]);
  setRealtimePublisher(createEmitterPublisher(redisUrl).publisher);
  // Uploads are handed to the worker (virus scan, thumbnails) through this queue.
  setFileJobQueue(createFileJobQueue(redisUrl).queue);
  // New messages are handed to the worker, which sends in-app alerts and Web Push.
  setNotifyQueue(createNotifyQueue(redisUrl).queue);
  // Caps API writes per person (see lib/api.ts).
  setRateLimiter(createRedisRateLimiter(redisUrl).limiter);
}
