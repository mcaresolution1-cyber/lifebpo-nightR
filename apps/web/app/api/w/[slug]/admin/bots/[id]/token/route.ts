import { regenerateBotToken } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Replaces the bot's API token; the old one stops working at once. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) =>
  regenerateBotToken(actor, params.id),
);
