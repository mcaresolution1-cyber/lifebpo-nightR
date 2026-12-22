import { inviteToCall } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { userIds } rings members of the conversation who are not in the call yet. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  inviteToCall(actor, params.id, body),
);
