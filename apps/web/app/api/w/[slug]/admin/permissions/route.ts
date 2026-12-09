import { getPermissionMatrix, setPermission } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => ({ matrix: await getPermissionMatrix(actor) }));

/** Body: { role, permission, allowed: true | false | null } (null: back to the default). */
export const PUT = workspaceRoute(async ({ actor, body }) => {
  const b = asObject(body);
  await setPermission(actor, { role: b.role, permission: b.permission, allowed: b.allowed });
  return { matrix: await getPermissionMatrix(actor) };
});
