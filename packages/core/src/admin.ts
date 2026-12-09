import { prisma, type Prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { appendAudit, verifyAuditChain } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { csvFile } from "./csv";
import { forbidden, invalid } from "./errors";
import {
  DEFAULT_MATRIX,
  OWNER_LOCKED,
  type Permission,
  PERMISSIONS,
  resolveScope,
  ROLE_RANK,
  ROLES,
  type Scope,
} from "./permissions";

// ───────────────────────── permission matrix ─────────────────────────

export interface MatrixCell {
  scope: Scope;
  /** What the role gets without an override. */
  defaultScope: Scope;
  overridden: boolean;
  /** I may change this cell. */
  editable: boolean;
}

export interface MatrixRow {
  permission: Permission;
  label: string;
  cells: Record<Role, MatrixCell>;
}

function canEditRole(actor: Actor, role: Role, permission: Permission): boolean {
  if (!can(actor, "permissions.manage")) return false;
  if (role === "OWNER" && OWNER_LOCKED.has(permission)) return false;
  // Only the Owner edits their own role's or higher roles' permissions.
  return actor.role === "OWNER" || ROLE_RANK[role] > ROLE_RANK[actor.role];
}

export async function getPermissionMatrix(actor: Actor): Promise<MatrixRow[]> {
  if (!can(actor, "permissions.manage") && !can(actor, "audit.view")) throw forbidden();
  const grants = await prisma.permissionGrant.findMany({ where: { workspaceId: actor.workspaceId } });
  return (Object.keys(PERMISSIONS) as Permission[]).map((permission) => ({
    permission,
    label: PERMISSIONS[permission],
    cells: Object.fromEntries(
      ROLES.map((role) => [
        role,
        {
          scope: resolveScope(role, permission, grants),
          defaultScope: DEFAULT_MATRIX[permission][role],
          overridden: grants.some((g) => g.role === role && g.permission === permission),
          editable: canEditRole(actor, role, permission),
        },
      ]),
    ) as Record<Role, MatrixCell>,
  }));
}

/** Turns a permission on or off for a role; `null` goes back to the default. */
export async function setPermission(actor: Actor, input: { role: unknown; permission: unknown; allowed: unknown }) {
  assertCan(actor, "permissions.manage");
  const role = z.enum(ROLES).safeParse(input.role);
  const permission = z.enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]]).safeParse(input.permission);
  const allowed = z.boolean().nullable().safeParse(input.allowed);
  if (!role.success || !permission.success || !allowed.success) throw invalid("Invalid permission change.");
  if (!canEditRole(actor, role.data, permission.data)) throw forbidden("You cannot change this permission for that role.");
  const key = { workspaceId: actor.workspaceId, role: role.data, permission: permission.data };
  await prisma.$transaction(async (tx) => {
    const before = await tx.permissionGrant.findUnique({ where: { workspaceId_role_permission: key } });
    const isDefault = allowed.data === null || allowed.data === (DEFAULT_MATRIX[permission.data][role.data] !== "none");
    if (isDefault) await tx.permissionGrant.deleteMany({ where: key });
    else
      await tx.permissionGrant.upsert({
        where: { workspaceId_role_permission: key },
        create: { ...key, allowed: allowed.data! },
        update: { allowed: allowed.data! },
      });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "permissions.changed",
      targetType: "role",
      targetId: role.data,
      ip: actor.ip,
      meta: { permission: permission.data, from: before?.allowed ?? null, to: isDefault ? null : allowed.data },
    });
  });
}

// ───────────────────────── audit log viewer ─────────────────────────

export interface AuditEventDTO {
  id: string;
  createdAt: string;
  action: string;
  actorId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  ip: string | null;
  meta: Record<string, unknown>;
}

const auditQuery = z.object({
  action: z.string().trim().max(80).optional(),
  actorId: z.string().max(80).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  before: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function auditWhere(actor: Actor, q: z.infer<typeof auditQuery>): Prisma.AuditLogWhereInput {
  return {
    workspaceId: actor.workspaceId,
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.actorId ? { actorId: q.actorId } : {}),
    ...(q.from || q.to
      ? {
          createdAt: {
            ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}),
            ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 86_400_000) } : {}),
          },
        }
      : {}),
  };
}

const toAuditDTO = (r: Prisma.AuditLogGetPayload<{ include: { actor: { select: { name: true } } } }>): AuditEventDTO => ({
  id: r.id,
  createdAt: r.createdAt.toISOString(),
  action: r.action,
  actorId: r.actorId,
  actorName: r.actor?.name ?? null,
  targetType: r.targetType,
  targetId: r.targetId,
  ip: r.ip,
  meta: (r.meta ?? {}) as Record<string, unknown>,
});

/** Audit events, newest first, 50 at a time (`before`: the last id of the previous page). */
export async function listAuditEvents(actor: Actor, input: unknown) {
  assertCan(actor, "audit.view");
  const parsed = auditQuery.safeParse(input ?? {});
  if (!parsed.success) throw invalid("Invalid filter.");
  const q = parsed.data;
  const where = auditWhere(actor, q);
  if (q.before) {
    const cursor = await prisma.auditLog.findUnique({ where: { id: q.before }, select: { createdAt: true, id: true } });
    if (cursor) where.OR = [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }];
  }
  const rows = await prisma.auditLog.findMany({
    where,
    include: { actor: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  return { events: rows.slice(0, q.limit).map(toAuditDTO), hasMore: rows.length > q.limit };
}

/** The filtered log as CSV (up to 50,000 rows). The export itself is logged. */
export async function auditCsv(actor: Actor, input: unknown): Promise<string> {
  assertCan(actor, "audit.view");
  assertCan(actor, "data.export");
  const parsed = auditQuery.safeParse(input ?? {});
  if (!parsed.success) throw invalid("Invalid filter.");
  const rows = await prisma.auditLog.findMany({
    where: auditWhere(actor, parsed.data),
    include: { actor: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50_000,
  });
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "audit.exported",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: { rows: rows.length, filter: { ...parsed.data, limit: undefined } },
    }),
  );
  return csvFile(
    ["Time (UTC)", "Action", "By", "Target type", "Target", "IP", "Details", "Hash"],
    rows.map((r) => [
      r.createdAt.toISOString(),
      r.action,
      r.actor?.name ?? (r.actorId ? r.actorId : "System"),
      r.targetType ?? "",
      r.targetId ?? "",
      r.ip ?? "",
      JSON.stringify(r.meta ?? {}),
      r.hash,
    ]),
  );
}

/** Checks the hash chain: null when intact, else the first entry that was altered. */
export async function checkAuditChain(actor: Actor): Promise<{ intact: boolean; brokenAt: string | null; count: number }> {
  assertCan(actor, "audit.view");
  const [brokenAt, count] = await Promise.all([
    verifyAuditChain(actor.workspaceId),
    prisma.auditLog.count({ where: { workspaceId: actor.workspaceId } }),
  ]);
  return { intact: brokenAt === null, brokenAt, count };
}
