import { createIncomingWebhook } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** { conversationId } → { hook, token } (the URL's token is shown once). */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  createIncomingWebhook(actor, params.id, String(asObject(body).conversationId ?? "")),
);
