import "server-only";
import { type CrmActor, DomainError, requireCrm } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { workspaceRoute } from "./api";

/** A sign-in this recent counts as having just confirmed who you are (for a CRM PIN reset without a password). */
export const RECENT_SIGN_IN_MS = 10 * 60_000;

/** Whether a session was signed into recently enough to count as just confirming who you are. */
export function isRecentSignIn(sessionCreatedAt: Date | string, now = Date.now()): boolean {
  return now - new Date(sessionCreatedAt).getTime() < RECENT_SIGN_IN_MS;
}

/** Whether the person signs in with a password (otherwise only with Google), so a PIN reset asks for it. */
export async function hasAccountPassword(userId: string): Promise<boolean> {
  return (await prisma.account.count({ where: { userId, providerId: "credential", password: { not: null } } })) > 0;
}

type Ctx<P> = { actor: CrmActor; params: P; request: Request; body: unknown };

/**
 * Wraps a CRM API route: the caller must be signed in, have CRM access, and have unlocked the CRM on this device
 * (403 "CRM_LOCKED" otherwise; 404 for people without CRM access). Unexpected errors are logged without their
 * details, which could contain client data.
 */
export function crmRoute<P extends { slug: string }>(
  handler: (args: Ctx<P>) => Promise<unknown>,
  opts: { rawBody?: boolean } = {},
) {
  return workspaceRoute<P>(async ({ actor, params, request, body, sessionId }) => {
    const crm = await requireCrm(actor, sessionId);
    try {
      return await handler({ actor: crm, params, request, body });
    } catch (e) {
      if (e instanceof DomainError || e instanceof Response) throw e;
      console.error(
        `[crm] ${request.method} ${new URL(request.url).pathname.replace(/FE-[0-9A-F-]+/gi, "FE-…")} failed: ${e instanceof Error ? e.name : "error"}`,
      );
      throw new Error("CRM request failed");
    }
  }, opts);
}
