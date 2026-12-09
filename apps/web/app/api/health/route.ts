import { prisma } from "@teamhub/db";

export const dynamic = "force-dynamic";

/** Liveness and database check for Docker and load balancers; `time` lets clients measure clock skew. */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json({ ok: true, time: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
