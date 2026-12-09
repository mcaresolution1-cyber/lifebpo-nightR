import { prisma } from "@teamhub/db";
import { appendAudit } from "./audit";
import { notFound } from "./errors";
import { realtime } from "./events";

export interface SessionDTO {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ip: string | null;
  device: string;
  current: boolean;
}

/** A readable device name from a user agent: "Chrome on Windows". */
export function describeDevice(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/.test(ua)
        ? "iOS"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "an unknown system";
  return `${browser} on ${os}`;
}

/** My signed-in devices, most recently used first. */
export async function listMySessions(userId: string, currentSessionId: string): Promise<SessionDTO[]> {
  const rows = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
  });
  return rows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt.toISOString(),
    lastActiveAt: s.updatedAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    ip: s.ipAddress,
    device: describeDevice(s.userAgent),
    current: s.id === currentSessionId,
  }));
}

/** Signs one of my devices out (or all others with `others`). Open tabs on those devices are closed at once. */
export async function revokeMySessions(
  userId: string,
  currentSessionId: string,
  target: { sessionId: string } | { others: true },
  ip?: string | null,
): Promise<number> {
  const where = "others" in target ? { userId, id: { not: currentSessionId } } : { userId, id: target.sessionId };
  if (!("others" in target) && target.sessionId === currentSessionId) throw notFound("Use Sign out for this device.");
  const count = await prisma.$transaction(async (tx) => {
    const { count } = await tx.session.deleteMany({ where });
    if ("sessionId" in target && count === 0) throw notFound("That device is already signed out.");
    await appendAudit(tx, {
      workspaceId: null,
      actorId: userId,
      action: "auth.sessions_revoked",
      targetType: "user",
      targetId: userId,
      ip: ip ?? null,
      meta: { sessions: count, scope: "others" in target ? "others" : "one" },
    });
    return count;
  });
  // Sockets re-check their session on a timer; this makes the revoked tabs check now.
  realtime().toUsers([userId], "session:check", undefined);
  return count;
}
