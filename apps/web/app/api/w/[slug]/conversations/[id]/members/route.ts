import { addChannelMembers, listConversationMembers } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => listConversationMembers(actor, params.id));

/** Body: { userIds: string[] } */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const { userIds } = asObject(body);
  await addChannelMembers(actor, params.id, Array.isArray(userIds) ? userIds.map(String) : []);
  return listConversationMembers(actor, params.id);
});
