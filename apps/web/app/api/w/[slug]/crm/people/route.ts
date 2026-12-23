import { activeAgencies, agencyWriters, crmPeople, isAdminRole } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { crmRoute } from "@/lib/crm";

/**
 * Writing agents, closers and partner agencies, for assignment pickers and filters (people who assign leads only).
 * A partner agency's manager gets only the agency's own writing agents.
 */
export const GET = crmRoute(async ({ actor }) => {
  if (actor.agencyId) {
    if (!actor.agencyManager) return { writers: [], closers: [], agencies: [] };
    const writers = await agencyWriters(actor.workspaceId, actor.agencyId);
    return { writers: writers.map((w) => ({ ...w, agencyId: actor.agencyId })), closers: [], agencies: [], agencyManager: true };
  }
  if (!(isAdminRole(actor.crm.role) || actor.crm.role === "LEADER")) return { writers: [], closers: [], agencies: [] };
  const [people, agencies] = await Promise.all([
    crmPeople(actor.workspaceId, ["WRITER", "CLOSER", "LEADER"]),
    activeAgencies(actor.workspaceId),
  ]);
  const tagged = await prisma.workspaceMember.findMany({
    where: { workspaceId: actor.workspaceId, userId: { in: people.map((p) => p.userId) }, agencyId: { not: null } },
    select: { userId: true, agencyId: true },
  });
  const agencyOf = new Map(tagged.map((t) => [t.userId, t.agencyId]));
  return {
    writers: people.filter((p) => p.role === "WRITER").map((p) => ({ ...p, agencyId: agencyOf.get(p.userId) ?? null })),
    closers: people.filter((p) => p.role !== "WRITER" && (actor.crm.role !== "LEADER" || p.teamId === actor.crm.teamId)),
    agencies: agencies.map((a) => ({ id: a.id, name: a.name })),
  };
});
