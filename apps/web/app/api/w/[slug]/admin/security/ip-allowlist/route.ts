import { setIpAllowlist } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { entries: string[] } */
export const PUT = workspaceRoute(async ({ actor, body }) => setIpAllowlist(actor, asObject(body).entries));
