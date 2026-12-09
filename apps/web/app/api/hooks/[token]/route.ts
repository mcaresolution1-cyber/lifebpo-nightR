import { postIncomingWebhook } from "@teamhub/core";
import { integrationRoute } from "@/lib/api";

/** Incoming webhook: POST {"text": "…"} posts as the webhook's bot in its channel. */
export const POST = integrationRoute<{ token: string }>(async ({ params, body }) => {
  const m = await postIncomingWebhook(params.token, body);
  return { ok: true, messageId: m.id };
});
