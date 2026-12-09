import { getAnalytics } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** ?days=7|30|90 */
export const GET = workspaceRoute(async ({ actor, request }) =>
  getAnalytics(actor, new URL(request.url).searchParams.get("days") ?? 30),
);
