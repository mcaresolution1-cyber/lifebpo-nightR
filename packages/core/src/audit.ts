import { createHash } from "node:crypto";
import { prisma, type Prisma } from "@teamhub/db";

type Tx = Prisma.TransactionClient;

export interface AuditEntry {
  workspaceId: string | null;
  actorId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  ip?: string | null;
  meta?: Record<string, unknown>;
}

/** Stable JSON: keys sorted at every level so the hash does not depend on insertion order. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export function computeAuditHash(prevHash: string | null, entry: AuditEntry, createdAt: Date): string {
  const payload = canonical({
    prevHash,
    workspaceId: entry.workspaceId,
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    ip: entry.ip ?? null,
    meta: entry.meta ?? {},
    createdAt: createdAt.toISOString(),
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Appends an audit entry inside the given transaction. Entries are hash-chained per workspace;
 * an advisory lock serializes writers so the chain never forks.
 */
export async function appendAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  const chainKey = entry.workspaceId ?? "global";
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"audit:" + chainKey}))`;
  const last = await tx.auditLog.findFirst({
    where: { workspaceId: entry.workspaceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { hash: true },
  });
  const prevHash = last?.hash ?? null;
  const createdAt = new Date();
  await tx.auditLog.create({
    data: {
      workspaceId: entry.workspaceId,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      ip: entry.ip ?? null,
      meta: (entry.meta ?? {}) as Prisma.InputJsonValue,
      prevHash,
      hash: computeAuditHash(prevHash, entry, createdAt),
      createdAt,
    },
  });
}

/** Recomputes the chain for a workspace. Returns the id of the first broken entry, or null if intact. */
export async function verifyAuditChain(workspaceId: string | null): Promise<string | null> {
  const rows = await prisma.auditLog.findMany({
    where: { workspaceId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  let prev: string | null = null;
  for (const r of rows) {
    const expected = computeAuditHash(
      prev,
      {
        workspaceId: r.workspaceId,
        actorId: r.actorId,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        ip: r.ip,
        meta: r.meta as Record<string, unknown>,
      },
      r.createdAt,
    );
    if (r.prevHash !== prev || r.hash !== expected) return r.id;
    prev = r.hash;
  }
  return null;
}
