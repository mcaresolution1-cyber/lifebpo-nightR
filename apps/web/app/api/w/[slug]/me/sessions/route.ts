import { listMySessions, revokeMySessions } from "@teamhub/core";
import { headers } from "next/headers";
import { asObject, workspaceRoute } from "@/lib/api";
import { auth } from "@/lib/auth";

async function currentSession() {
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) throw new Error("No session");
  return s.session;
}

/** My signed-in devices. */
export const GET = workspaceRoute(async ({ actor }) => ({
  sessions: await listMySessions(actor.userId, (await currentSession()).id),
}));

/** Body: { sessionId } signs that device out; { others: true } signs out every other device. */
export const DELETE = workspaceRoute(async ({ actor, body }) => {
  const b = asObject(body);
  const current = (await currentSession()).id;
  const target = b.others === true ? { others: true as const } : { sessionId: String(b.sessionId ?? "") };
  return { revoked: await revokeMySessions(actor.userId, current, target, actor.ip) };
});
