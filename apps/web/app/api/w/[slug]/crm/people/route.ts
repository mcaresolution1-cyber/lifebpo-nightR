import { crmPeople, isAdminRole } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

/** Writing agents and closers, for assignment pickers and filters (people who review leads only). */
export const GET = crmRoute(async ({ actor }) => {
  if (!(isAdminRole(actor.crm.role) || actor.crm.role === "LEADER")) return { writers: [], closers: [] };
  const people = await crmPeople(actor.workspaceId, ["WRITER", "CLOSER", "LEADER"]);
  return {
    writers: people.filter((p) => p.role === "WRITER"),
    closers: people.filter((p) => p.role !== "WRITER" && (actor.crm.role !== "LEADER" || p.teamId === actor.crm.teamId)),
  };
});
