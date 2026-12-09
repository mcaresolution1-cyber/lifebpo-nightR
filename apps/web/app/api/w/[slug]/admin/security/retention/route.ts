import { setWorkspaceRetention } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { days: number | null } */
export const PUT = workspaceRoute(async ({ actor, body }) => setWorkspaceRetention(actor, asObject(body).days));
