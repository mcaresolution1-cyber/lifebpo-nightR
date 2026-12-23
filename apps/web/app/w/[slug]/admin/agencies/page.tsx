import { can, listAgencies } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { Agencies } from "@/components/admin/agencies";
import { env } from "@/lib/env";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Agencies" };

export default async function AgenciesAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "workspace.manage")) notFound();
  const agencies = await listAgencies(actor);
  return (
    <AdminPage
      title="Agencies"
      description="Partner agencies work your CRM leads from a portal with their own name and colour. Their people sign in with the agency's email address."
    >
      <Agencies
        key={agencies.map((a) => `${a.id}:${a.members}:${a.invited}`).join(",")}
        slug={slug}
        agencies={agencies}
        appUrl={env.appUrl}
      />
    </AdminPage>
  );
}
