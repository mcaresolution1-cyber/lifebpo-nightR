import { createRealtimeServer } from "./server";

const port = Number(process.env.REALTIME_PORT ?? 3001);
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const origins = (process.env.APP_URL ?? "http://localhost:3000").split(",").map((o) => o.trim());

const server = await createRealtimeServer({ redisUrl, allowedOrigins: origins });
server.httpServer.listen(port, () => console.log(`[realtime] listening on :${port} for ${origins.join(", ")}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
