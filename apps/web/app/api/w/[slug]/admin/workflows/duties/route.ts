import { listWorkflowDuties, setWorkflowDuty } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Who holds the HR, IT and Finance approval duties, team leads, and what workflows still need. */
export const GET = workspaceRoute(async ({ actor }) => listWorkflowDuties(actor));

/** { duty, userIds }: the full list of people who hold a duty. */
export const PUT = workspaceRoute(async ({ actor, body }) => setWorkflowDuty(actor, body));
