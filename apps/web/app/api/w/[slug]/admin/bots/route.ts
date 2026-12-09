import { createBot, listBots } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listBots(actor));

/** { name, description } → { bot, token } (the token is shown once). */
export const POST = workspaceRoute(async ({ actor, body }) => createBot(actor, body));
