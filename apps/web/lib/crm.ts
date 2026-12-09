import "server-only";
import { type CrmActor, DomainError, requireCrm } from "@teamhub/core";
import { workspaceRoute } from "./api";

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
