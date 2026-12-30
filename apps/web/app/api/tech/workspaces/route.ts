import { listAllWorkspaces, techCreateWorkspace } from "@teamhub/core";
import { asObject, techRoute } from "@/lib/api";
import { deliverSuperAdminInvite } from "@/lib/tech";

export const GET = techRoute(async ({ tech }) => listAllWorkspaces(tech));

/** Creates a workspace; with superAdminEmail, also invites its first Super Admin. */
export const POST = techRoute(async ({ tech, body }) => {
  const b = asObject(body);
  const { workspace, invite } = await techCreateWorkspace(tech, {
    name: String(b.name ?? ""),
    slug: String(b.slug ?? ""),
    superAdminEmail: typeof b.superAdminEmail === "string" ? b.superAdminEmail : null,
  });
  return { workspace, invite: invite ? await deliverSuperAdminInvite(invite, workspace.name, workspace.id) : null };
});
