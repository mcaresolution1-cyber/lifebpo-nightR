import { listMembers } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { TeamAccess } from "@/components/crm/team-access";
import { crmPage } from "@/lib/crm-page";

export default async function TeamAccessPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor, role } = await crmPage(slug, ["ADMIN", "SUPER_ADMIN"]);
  const [members, teams] = await Promise.all([
    listMembers(actor),
    prisma.team.findMany({
      where: { workspaceId: actor.workspaceId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return (
    <TeamAccess
      slug={slug}
      role={role}
      // Guests have no CRM, except a partner agency's people (as writing agents).
      people={members
        .filter((m) => m.role !== "GUEST" || m.agencyName)
        .map((m) => ({ userId: m.userId, name: m.agencyName ? `${m.name} (${m.agencyName})` : m.name, email: m.email }))}
      teams={teams}
    />
  );
}
