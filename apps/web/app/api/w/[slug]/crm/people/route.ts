import { activeAgencies, agencyWriters, crmPeople, isAdminRole } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { crmRoute } from "@/lib/crm";

/**
 * Writing agents, closers and partner agencies, for assignment pickers and filters (people who assign leads, and
 * closers, who choose the writing agent as they submit: they get only the writing agents and agencies).
 * A partner agency's manager gets only the agency's own writing agents.
 */
export const GET = crmRoute(async ({ actor }) => {
  if (actor.agencyId) {
    if (!actor.agencyManager) return { writers: [], closers: [], agencies: [] };
    const writers = await agencyWriters(actor.workspaceId, actor.agencyId);
    return { writers: writers.map((w) => ({ ...w, agencyId: actor.agencyId })), closers: [], agencies: [], agencyManager: true };
  }
  const closer = actor.crm.role === "CLOSER";
  if (!(isAdminRole(actor.crm.role) || actor.crm.role === "LEADER" || closer)) return { writers: [], closers: [], agencies: [] };
  const [people, agencies] = await Promise.all([
    crmPeople(actor.workspaceId, closer ? ["WRITER"] : ["WRITER", "CLOSER", "LEADER"]),
    activeAgencies(actor.workspaceId),
  ]);
  const tagged = await prisma.workspaceMember.findMany({
    where: { workspaceId: actor.workspaceId, userId: { in: people.map((p) => p.userId) }, agencyId: { not: null } },
    select: { userId: true, agencyId: true },
  });
  const agencyOf = new Map(tagged.map((t) => [t.userId, t.agencyId]));
  const live = new Set(agencies.map((a) => a.id));
  // Every active writing agent: the company's and those of active partner agencies (a closer picks one at submit).
  const writers = people
    .filter((p) => p.role === "WRITER")
    .map((p) => ({ ...p, agencyId: agencyOf.get(p.userId) ?? null }))
    .filter((p) => !p.agencyId || live.has(p.agencyId));
  if (closer) return { writers, closers: [], agencies: agencies.map((a) => ({ id: a.id, name: a.name })) };
  return {
    writers,
    closers: people.filter((p) => p.role !== "WRITER" && (actor.crm.role !== "LEADER" || p.teamId === actor.crm.teamId)),
    agencies: agencies.map((a) => ({ id: a.id, name: a.name })),
  };
});
