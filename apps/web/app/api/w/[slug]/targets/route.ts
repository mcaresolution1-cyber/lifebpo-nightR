import { listTargets, setTarget } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor, request }) =>
  listTargets(actor, new URL(request.url).searchParams.get("teamId") ?? ""),
);
export const PUT = workspaceRoute(async ({ actor, body }) => setTarget(actor, body));
