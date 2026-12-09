import { recordConsent } from "@teamhub/core";
import { headers } from "next/headers";
import { workspaceRoute } from "@/lib/api";

/** { decision: "AGREED" | "DECLINED" | "WITHDRAWN", termsVersion } — logged with time, IP and browser. */
export const POST = workspaceRoute(async ({ actor, body }) => {
  const h = await headers();
  return recordConsent(actor, body, { ip: actor.ip ?? null, userAgent: h.get("user-agent") });
});
