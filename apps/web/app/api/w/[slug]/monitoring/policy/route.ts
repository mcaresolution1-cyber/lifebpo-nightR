import {
  can,
  forbidden,
  lockedMonitoringRoles,
  monitoringPolicy,
  scopeOf,
  toPolicyDTO,
  updateMonitoringPolicy,
} from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/**
 * People who configure monitoring (monitoring.manage) and workspace-wide attendance managers can see the policy;
 * lockedRoles are the roles this person may not switch monitoring on or off for (Owner/Admin decide those).
 */
export const GET = workspaceRoute(async ({ actor }) => {
  if (!can(actor, "monitoring.manage") && scopeOf(actor, "attendance.manage") !== "all") throw forbidden();
  return {
    ...toPolicyDTO(await monitoringPolicy(actor.workspaceId)),
    canEdit: can(actor, "monitoring.manage"),
    lockedRoles: lockedMonitoringRoles(actor),
    canEditAdminAccess: actor.role === "OWNER" || actor.role === "ADMIN",
  };
});

export const PUT = workspaceRoute(async ({ actor, body }) => updateMonitoringPolicy(actor, body));
