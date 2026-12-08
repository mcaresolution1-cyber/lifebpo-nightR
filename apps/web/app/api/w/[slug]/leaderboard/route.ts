import { leaderboard } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const q = (request: Request) => new URL(request.url).searchParams;

/** ?teamId=&metric=LEADS_CONVERTED|LEADS_CREATED&period=DAY|WEEK|MONTH&back=0 */
export const GET = workspaceRoute(async ({ actor, request }) => {
  const s = q(request);
  return leaderboard(actor, {
    teamId: s.get("teamId"),
    metric: s.get("metric") || undefined,
    period: s.get("period") || undefined,
    back: Number(s.get("back") ?? 0),
  });
});
