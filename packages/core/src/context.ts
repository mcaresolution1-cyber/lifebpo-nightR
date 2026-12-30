import { prisma, type Role } from "@teamhub/db";
import { forbidden, notFound } from "./errors";
import { ipAllowed, NETWORK_BLOCKED } from "./network";
import { canAssignRole, canManageMember, hasPermission, type Permission, resolveScope, type Scope } from "./permissions";

/** The authenticated caller, resolved against one workspace. Build it with `loadActor`. */
export interface Actor {
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  role: Role;
  grants: { role: Role; permission: string; allowed: boolean }[];
  ip?: string | null;
  /** Set for a partner agency's people: they use only the agency's branded CRM portal. */
  agencyId?: string | null;
  /** An agency manager shares the agency's leads out to its writing agents. */
  agencyManager?: boolean;
  /**
   * The Tech Administration account working in this workspace's Admin console. It is not a member: it acts with
   * Super Admin rights and may also add or remove Super Admins.
   */
  tech?: boolean;
}

/** Whether the actor may give someone `role` (the Tech Administration may give any role, Super Admin included). */
export function actorCanAssign(actor: Actor, role: Role): boolean {
  return actor.tech === true || canAssignRole(actor.role, role);
}

/** Whether the actor may manage a member who holds `targetRole`. */
export function actorCanManage(actor: Actor, targetRole: Role): boolean {
  return actor.tech === true || canManageMember(actor.role, targetRole);
}

/**
 * Applies the workspace's IP allowlist. `ip` undefined means an internal call (no request); null means a request
 * whose address is unknown, which a non-empty allowlist rejects. The Owner is never locked out.
 */
function checkNetwork(role: Role, ip: string | null | undefined, allowlist: readonly string[]) {
  if (ip === undefined || role === "OWNER") return;
  if (!ipAllowed(ip, allowlist)) throw forbidden(NETWORK_BLOCKED);
}

/** Loads the caller's active membership in a workspace. Non-members get NOT_FOUND so workspaces cannot be probed. */
export async function loadActor(userId: string, workspaceSlug: string, ip?: string | null): Promise<Actor> {
  const membership = await prisma.workspaceMember.findFirst({
    where: { userId, status: "ACTIVE", user: { isActive: true }, workspace: { slug: workspaceSlug } },
    include: { workspace: { include: { grants: true } }, agency: { select: { active: true } } },
  });
  // A deactivated partner agency closes its people's access at once.
  if (!membership || (membership.agency && !membership.agency.active)) throw notFound("Workspace not found.");
  checkNetwork(membership.role, ip, membership.workspace.ipAllowlist);
  return {
    userId,
    workspaceId: membership.workspaceId,
    workspaceSlug: membership.workspace.slug,
    role: membership.role,
    grants: membership.workspace.grants,
    ip: ip ?? null,
    agencyId: membership.agencyId,
    agencyManager: membership.agencyManager,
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
    include: { workspace: { include: { grants: true } }, agency: { select: { active: true } } },
  });
  // A deactivated partner agency closes its people's access at once.
  if (!membership || (membership.agency && !membership.agency.active)) throw notFound("Workspace not found.");
  checkNetwork(membership.role, ip, membership.workspace.ipAllowlist);
  return {
    userId,
    workspaceId,
    workspaceSlug: membership.workspace.slug,
    role: membership.role,
    grants: membership.workspace.grants,
    ip: ip ?? null,
    agencyId: membership.agencyId,
    agencyManager: membership.agencyManager,
  };
}
