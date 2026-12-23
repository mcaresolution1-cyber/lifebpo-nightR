import { isAllowedEmail } from "@teamhub/core";
import { prisma } from "@teamhub/db";

const COOKIE_NAMES = ["__Secure-better-auth.session_token", "better-auth.session_token"];

/** Extracts the Better Auth session token from a Cookie header. The cookie value is "<token>.<signature>". */
export function sessionTokenFromCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!COOKIE_NAMES.includes(name)) continue;
    let value = part.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      return null;
    }
    const token = value.split(".")[0];
    if (token && /^[\w-]{16,128}$/.test(token)) return token;
  }
  return null;
}

export interface SocketIdentity {
  userId: string;
  sessionId: string;
  expiresAt: Date;
}

/**
 * Validates the session token against the database (the same table Better Auth uses), so revoked sessions,
 * deactivated users and removed email domains are refused.
 */
export async function authenticate(token: string | null): Promise<SocketIdentity | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { token },
    select: { id: true, userId: true, expiresAt: true, user: { select: { isActive: true, email: true } } },
  });
  if (!session || session.expiresAt <= new Date() || !session.user.isActive) return null;
  if (!(await isAllowedEmail(session.user.email))) return null;
  return { userId: session.userId, sessionId: session.id, expiresAt: session.expiresAt };
}

export async function sessionStillValid(identity: SocketIdentity): Promise<boolean> {
  const s = await prisma.session.findUnique({
    where: { id: identity.sessionId },
    select: { expiresAt: true, user: { select: { isActive: true } } },
  });
  return Boolean(s && s.expiresAt > new Date() && s.user.isActive);
}
