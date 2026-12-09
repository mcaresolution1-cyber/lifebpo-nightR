import { authenticateBot } from "@teamhub/core";
import { integrationRoute } from "@/lib/api";

export const GET = integrationRoute(async ({ request }) => {
  const s = await authenticateBot(request.headers.get("authorization"));
  return { id: s.botId, userId: s.actor.userId, name: s.name, workspace: s.actor.workspaceSlug };
});
