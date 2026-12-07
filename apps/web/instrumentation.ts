/** Runs once per server start: connects core's realtime events to the socket service through Redis. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.warn("[teamhub] REDIS_URL is not set: changes made through the web app will not be pushed to open sockets.");
    return;
  }
  const [{ setRealtimePublisher }, { createEmitterPublisher }] = await Promise.all([
    import("@teamhub/core"),
    import("@teamhub/realtime-bus"),
  ]);
  setRealtimePublisher(createEmitterPublisher(redisUrl).publisher);
}
