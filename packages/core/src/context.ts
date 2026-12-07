import { prisma, type Role } from "@teamhub/db";
import { forbidden, notFound } from "./errors";
import { hasPermission, type Permission, resolveScope, type Scope } from "./permissions";

/** The authenticated caller, resolved against one workspace. Build it with `loadActor`. */
export interface Actor {
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  role: Role;
  grants: { role: Role; permission: string; allowed: boolean }[];
  ip?: string | null;
}

/** Loads the caller's active membership in a workspace. Non-members get NOT_FOUND so workspaces cannot be probed. */
export async function loadActor(userId: string, workspaceSlug: string, ip?: string | null): Promise<Actor> {
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId, status: "ACTIVE", user: { isActive: true }, workspace: { slug: workspaceSlug } },
    include: { workspace: { include: { grants: true } } },
  });
  if (!membership) throw notFound("Workspace not found.");
  return {
    userId,
    workspaceId: membership.workspaceId,
    workspaceSlug: membership.workspace.slug,
    role: membership.role,
    grants: membership.workspace.grants,
    ip: ip ?? null,
  };
}

export function scopeOf(actor: Actor, permission: Permission): Scope {
  return resolveScope(actor.role, permission, actor.grants);
}

export function can(actor: Actor, permission: Permission): boolean {
  return hasPermission(actor.role, permission, actor.grants);
}

export function assertCan(actor: Actor, permission: Permission): void {
  if (!can(actor, permission)) throw forbidden();
}

/** Same as `loadActor`, keyed by workspace id (used by the realtime service, which knows ids, not slugs). */
export async function loadActorById(userId: string, workspaceId: string, ip?: string | null): Promise<Actor> {
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId, workspaceId, status: "ACTIVE", user: { isActive: true } },
    include: { workspace: { include: { grants: true } } },
  });
  if (!membership) throw notFound("Workspace not found.");
  return {
    userId,
    workspaceId,
    workspaceSlug: membership.workspace.slug,
    role: membership.role,
    grants: membership.workspace.grants,
    ip: ip ?? null,
  };
}
