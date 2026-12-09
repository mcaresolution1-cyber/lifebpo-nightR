import { monitoringState } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Whether capture should run for me now, and why not. */
export const GET = workspaceRoute(async ({ actor }) => monitoringState(actor));
