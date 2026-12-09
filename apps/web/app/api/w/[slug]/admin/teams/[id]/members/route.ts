import { addTeamMembers, removeTeamMember } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { userIds: string[], isLead?: boolean } — adds people, or changes whether they lead the team. */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const b = asObject(body);
  return addTeamMembers(actor, params.id, b.userIds, b.isLead === true);
});

/** Body: { userId } */
export const DELETE = workspaceRoute<P>(async ({ actor, params, body }) =>
  removeTeamMember(actor, params.id, String(asObject(body).userId ?? "")),
);
