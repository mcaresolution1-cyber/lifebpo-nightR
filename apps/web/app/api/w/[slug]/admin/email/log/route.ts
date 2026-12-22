import { listEmailLog } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Recent emails (no bodies). ?kind=invite|reset|test|hr|violation|shift|digest */
export const GET = workspaceRoute(async ({ actor, request }) =>
  listEmailLog(actor, { kind: new URL(request.url).searchParams.get("kind") ?? undefined }),
);
