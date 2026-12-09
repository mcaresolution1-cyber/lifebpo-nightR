import { myActivity } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** My Activity for ?day=YYYY-MM-DD (default today): my screenshots, hours and who viewed them. */
export const GET = workspaceRoute(async ({ actor, request }) =>
  myActivity(actor, Object.fromEntries(new URL(request.url).searchParams)),
);
