import { prisma } from "@teamhub/db";
import { type Actor, scopeOf } from "./context";
import type { Permission } from "./permissions";

/**
 * The people a scoped permission reaches: "all" for the whole workspace, otherwise a set of user ids.
 * dept: people in my departments · teams / team: people in any team I belong to · assigned / self: only me.
 */
export async function peopleInScope(actor: Actor, permission: Permission): Promise<"all" | Set<string>> {
  const scope = scopeOf(actor, permission);
  if (scope === "all") return "all";
  if (scope === "none") return new Set();
  if (scope === "self" || scope === "assigned") return new Set([actor.userId]);
  const mine = await prisma.teamMember.findMany({
    where: {
      userId: actor.userId,
      team: { workspaceId: actor.workspaceId, ...(scope === "dept" ? { kind: "DEPARTMENT" as const } : {}) },
    },
    select: { teamId: true },
  });
  const people = await prisma.teamMember.findMany({
    where: { teamId: { in: mine.map((t) => t.teamId) } },
    select: { userId: true },
  });
  return new Set([actor.userId, ...people.map((p) => p.userId)]);
}

export async function personInScope(actor: Actor, permission: Permission, userId: string): Promise<boolean> {
  const people = await peopleInScope(actor, permission);
  return people === "all" || people.has(userId);
}
