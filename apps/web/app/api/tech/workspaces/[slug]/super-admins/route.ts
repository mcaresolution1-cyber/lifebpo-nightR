import { techInviteSuperAdmin, techWorkspaceDetail } from "@teamhub/core";
import { asObject, techRoute } from "@/lib/api";
import { deliverSuperAdminInvite } from "@/lib/tech";

/** Invites a new Super Admin by email. */
export const POST = techRoute<{ slug: string }>(async ({ tech, params, body }) => {
  const invite = await techInviteSuperAdmin(tech, params.slug, String(asObject(body).email ?? ""));
  const ws = await techWorkspaceDetail(tech, params.slug);
  return deliverSuperAdminInvite(invite, ws.name, ws.id);
});
