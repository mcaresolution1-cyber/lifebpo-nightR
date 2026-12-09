import { saveScores, scoreSheet } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** ?teamId=&metric=SALES|TRANSFERS&day=YYYY-MM-DD — one day's results for a team, for its lead to fill in. */
export const GET = workspaceRoute(async ({ actor, request }) => {
  const s = new URL(request.url).searchParams;
  return scoreSheet(actor, { teamId: s.get("teamId"), metric: s.get("metric"), day: s.get("day") || undefined });
});

export const PUT = workspaceRoute(async ({ actor, body }) => saveScores(actor, body));
