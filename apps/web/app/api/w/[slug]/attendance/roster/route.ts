import { getRoster, setRoster } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const q = (request: Request) => new URL(request.url).searchParams;

/** ?from=YYYY-MM-DD&days=7&teamId= */
export const GET = workspaceRoute(async ({ actor, request }) =>
  getRoster(actor, {
    from: q(request).get("from"),
    days: Number(q(request).get("days") ?? 7),
    teamId: q(request).get("teamId") || null,
  }),
);

export const PUT = workspaceRoute(async ({ actor, body }) => setRoster(actor, body));
