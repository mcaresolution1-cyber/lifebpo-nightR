import { forwardMessage } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { conversationIds, clientMsgId } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) => {
  const input = asObject(body);
  return forwardMessage(actor, {
    messageId: params.id,
    conversationIds: Array.isArray(input.conversationIds) ? input.conversationIds.map(String) : [],
    clientMsgId: String(input.clientMsgId ?? ""),
  });
});
