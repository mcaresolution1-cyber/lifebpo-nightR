import { forbidden, monitoringPolicy, scopeOf, toPolicyDTO, updateMonitoringPolicy } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Owner and workspace-wide attendance managers can see the policy; only the owner changes it. */
export const GET = workspaceRoute(async ({ actor }) => {
  if (actor.role !== "OWNER" && scopeOf(actor, "attendance.manage") !== "all") throw forbidden();
  return toPolicyDTO(await monitoringPolicy(actor.workspaceId));
});

export const PUT = workspaceRoute(async ({ actor, body }) => updateMonitoringPolicy(actor, body));
