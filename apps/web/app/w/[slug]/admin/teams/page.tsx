import { can, listMembers, listTeams } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { TeamsAdmin } from "@/components/admin/teams-admin";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Teams" };

export default async function TeamsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "member.manage")) notFound();
  const [teams, members] = await Promise.all([listTeams(actor), listMembers(actor)]);
  return (
    <AdminPage
      title="Teams"
      description="Group people by department, site and campaign. Teams decide what Heads of Department, Managers and Team Leads can see in the headcount and analytics, and whose messages an HOD can moderate."
    >
      <TeamsAdmin slug={slug} teams={teams} people={members.map((m) => ({ userId: m.userId, name: m.name, email: m.email }))} />
    </AdminPage>
  );
}
