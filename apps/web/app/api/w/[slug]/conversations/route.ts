import { createChannel, getConversationSummary, listMyConversations, openDirectConversation } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listMyConversations(actor));

/** Body: { type: "channel", name, purpose?, visibility?, category?, isAnnouncement?, memberIds? } or { type: "direct", userIds } */
export const POST = workspaceRoute(async ({ actor, body }) => {
  const input = asObject(body);
  const conv =
    input.type === "direct"
      ? await openDirectConversation(actor, Array.isArray(input.userIds) ? input.userIds.map(String) : [])
      : await createChannel(actor, input as Parameters<typeof createChannel>[1]);
  return getConversationSummary(actor, conv.id);
});
