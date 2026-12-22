import { hrEmailAudience } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** People and teams HR can email. */
export const GET = workspaceRoute(async ({ actor }) => hrEmailAudience(actor));
