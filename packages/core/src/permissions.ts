import type { Role } from "@teamhub/db";

export const ROLES = ["OWNER", "ADMIN", "HR", "HOD", "MANAGER", "TEAM_LEAD", "AGENT", "GUEST"] as const satisfies readonly Role[];

/**
 * Lower number = more privileged. HR sits below Owner and Admin and above the line roles, so only an Owner or
 * Admin can make someone HR; what HR may actually do comes from the permission matrix below.
 */
export const ROLE_RANK: Record<Role, number> = {
  OWNER: 0,
  ADMIN: 1,
  HR: 2,
  HOD: 3,
  MANAGER: 4,
  TEAM_LEAD: 5,
  AGENT: 6,
  GUEST: 7,
};

/**
 * Owner and Admin: their own shifts, roster, monitoring and attendance are managed only by a Super Admin or Admin,
 * and the post-shift lock never applies to them.
 */
export const PROTECTED_ROLES: ReadonlySet<Role> = new Set(["OWNER", "ADMIN"]);
export const isProtectedRole = (role: Role) => PROTECTED_ROLES.has(role);

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: "Super Admin",
  ADMIN: "Admin",
  HR: "HR",
  HOD: "Head of Department",
  MANAGER: "Manager",
  TEAM_LEAD: "Team Lead",
  AGENT: "Agent",
  GUEST: "Guest",
};

/**
 * How far a permission reaches.
 * all: whole workspace · dept: the actor's departments · teams: teams the actor manages or belongs to
 * team: the actor's own team · assigned: records assigned to the actor · self: only themselves · none
 */
export type Scope = "all" | "dept" | "teams" | "team" | "assigned" | "self" | "none";

export const PERMISSIONS = {
  "channel.create.public": "Create public channels",
  "channel.create.private": "Create private groups (private channels)",
  "channel.members.add": "Add people to public channels they are in",
  "channel.manage.any": "Manage every channel and private group (admin console)",
  "dm.start": "Start one-to-one messages",
  "group.create": "Start group chats with several people",
  "announcement.post": "Post in announcement channels",
  "mention.channel": "Use @channel",
  "mention.all": "Use @all",
  "message.delete.any": "Delete other people's messages",
  "member.invite": "Invite members",
  "member.invite.guest": "Invite guests",
  "member.manage": "Deactivate members, change roles, reset sessions",
  "permissions.manage": "Edit the permission matrix",
  "workspace.manage": "Edit workspace settings",
  "data.export": "Export messages and data",
  "headcount.view": "View the headcount directory",
  "headcount.export": "Export the headcount directory",
  "attendance.manage": "Manage shifts and attendance",
  "monitoring.manage": "Configure breaks and the monitoring policy",
  "shift.lock.override": "Extend or lift someone's post-shift lock",
  "targets.manage": "Set team targets",
  "analytics.view": "View analytics",
  "audit.view": "View the audit log and retention settings",
  "integrations.manage": "Manage integrations and bots",
  "email.send": "Send emails to people from the app (HR email)",
} as const;

export type Permission = keyof typeof PERMISSIONS;

type Row = Record<Role, Scope>;
const row = (o: Scope, a: Scope, hr: Scope, h: Scope, m: Scope, tl: Scope, ag: Scope, g: Scope): Row => ({
  OWNER: o,
  ADMIN: a,
  HR: hr,
  HOD: h,
  MANAGER: m,
  TEAM_LEAD: tl,
  AGENT: ag,
  GUEST: g,
});

/** Default permission matrix (see docs/TEAMHUB_PLAN.md §5). Workspaces may override per role. */
export const DEFAULT_MATRIX: Record<Permission, Row> = {
  "channel.create.public": row("all", "all", "all", "all", "all", "all", "none", "none"),
  "channel.create.private": row("all", "all", "all", "all", "all", "all", "none", "none"),
  "channel.members.add": row("all", "all", "all", "all", "all", "all", "none", "none"),
  "channel.manage.any": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "dm.start": row("all", "all", "all", "all", "all", "all", "all", "assigned"),
  "group.create": row("all", "all", "all", "all", "all", "all", "none", "none"),
  "announcement.post": row("all", "all", "none", "all", "none", "none", "none", "none"),
  "mention.channel": row("all", "all", "all", "all", "all", "all", "none", "none"),
  "mention.all": row("all", "all", "none", "all", "none", "none", "none", "none"),
  "message.delete.any": row("all", "all", "none", "dept", "none", "none", "none", "none"),
  "member.invite": row("all", "all", "none", "all", "all", "none", "none", "none"),
  "member.invite.guest": row("all", "all", "none", "all", "none", "none", "none", "none"),
  "member.manage": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "permissions.manage": row("all", "none", "none", "none", "none", "none", "none", "none"),
  "workspace.manage": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "data.export": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "headcount.view": row("all", "all", "none", "dept", "teams", "team", "none", "none"),
  "headcount.export": row("all", "all", "none", "dept", "none", "none", "none", "none"),
  "attendance.manage": row("all", "all", "all", "all", "all", "team", "self", "none"),
  "monitoring.manage": row("all", "all", "all", "none", "none", "none", "none", "none"),
  "shift.lock.override": row("all", "all", "all", "none", "none", "none", "none", "none"),
  "targets.manage": row("all", "all", "none", "dept", "teams", "team", "none", "none"),
  "analytics.view": row("all", "all", "none", "dept", "teams", "none", "none", "none"),
  "audit.view": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "integrations.manage": row("all", "all", "none", "none", "none", "none", "none", "none"),
  "email.send": row("all", "all", "all", "none", "none", "none", "none", "none"),
};

/** Permissions the Owner always keeps, so a workspace can never lock itself out. */
export const OWNER_LOCKED: ReadonlySet<Permission> = new Set([
  "permissions.manage",
  "member.manage",
  "workspace.manage",
  "monitoring.manage",
]);

export interface Grant {
  role: Role;
  permission: string;
  allowed: boolean;
}

export function resolveScope(role: Role, permission: Permission, grants: readonly Grant[] = []): Scope {
  const fallback = DEFAULT_MATRIX[permission][role];
  if (role === "OWNER" && OWNER_LOCKED.has(permission)) return "all";
  const grant = grants.find((g) => g.role === role && g.permission === permission);
  if (!grant) return fallback;
  if (!grant.allowed) return "none";
  return fallback === "none" ? "all" : fallback;
}

export function hasPermission(role: Role, permission: Permission, grants: readonly Grant[] = []): boolean {
  return resolveScope(role, permission, grants) !== "none";
}

/**
 * Role assignment rule: you may only invite or assign roles below your own.
 * Nobody can grant OWNER through invites or role changes.
 */
export function canAssignRole(actorRole: Role, targetRole: Role): boolean {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  return ROLE_RANK[targetRole] > ROLE_RANK[actorRole];
}

/** Whether the actor may manage (change role, deactivate) a member holding `targetRole`. */
export function canManageMember(actorRole: Role, targetRole: Role): boolean {
  if (actorRole === "OWNER") return targetRole !== "OWNER";
  return ROLE_RANK[targetRole] > ROLE_RANK[actorRole];
}
