import { screenshotLink } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** { grantId? } → a one-minute link. Someone else's screenshot needs an active grant; the view is recorded. */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const g = asObject(body).grantId;
  return screenshotLink(actor, params.id, typeof g === "string" ? g : null);
});
