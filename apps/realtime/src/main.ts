import { setNotifyQueue } from "@teamhub/core";
import { createNotifyQueue } from "@teamhub/realtime-bus";
import { createRealtimeServer } from "./server";

const port = Number(process.env.REALTIME_PORT ?? 3001);
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const origins = (process.env.APP_URL ?? "http://localhost:3000").split(",").map((o) => o.trim());

const server = await createRealtimeServer({ redisUrl, allowedOrigins: origins });
// Messages sent over sockets are handed to the worker for notifications (push, in-app alerts).
const notify = createNotifyQueue(redisUrl);
setNotifyQueue(notify.queue);
server.httpServer.listen(port, () => console.log(`[realtime] listening on :${port} for ${origins.join(", ")}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await server.close();
    await notify.close();
    process.exit(0);
  });
}
