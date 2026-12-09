import { activityReport } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** ?from&to&teamId: activity percentages per person in my scope (no screenshots). */
export const GET = workspaceRoute(async ({ actor, request }) =>
  activityReport(actor, Object.fromEntries(new URL(request.url).searchParams)),
);
