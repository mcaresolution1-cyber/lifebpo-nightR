import { authenticateBot, botConversations } from "@teamhub/core";
import { integrationRoute } from "@/lib/api";

/** Chats the bot was added to. */
export const GET = integrationRoute(async ({ request }) => ({
  conversations: await botConversations(await authenticateBot(request.headers.get("authorization"))),
}));
