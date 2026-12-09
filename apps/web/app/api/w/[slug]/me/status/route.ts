import { setCustomStatus } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { status: { emoji, text, expiresAt } | null }. */
export const PUT = workspaceRoute<{ slug: string }>(async ({ actor, body }) => ({
  status: await setCustomStatus(actor, asObject(body).status ?? null),
}));
