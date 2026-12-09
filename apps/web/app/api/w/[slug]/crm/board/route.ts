import { crmLeaderboard } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

/** ?period=today|week|month|custom&from=&to=&teamId= */
export const GET = crmRoute(async ({ actor, request }) =>
  crmLeaderboard(actor, Object.fromEntries(new URL(request.url).searchParams)),
);
