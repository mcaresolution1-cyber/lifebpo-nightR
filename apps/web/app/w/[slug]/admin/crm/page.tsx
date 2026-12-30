import { crmConfigured, crmNeedsSuperAdmin } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { CrmBootstrap } from "@/components/crm/crm-bootstrap";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Closer CRM" };

export default async function CrmAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (actor.role !== "OWNER" || actor.tech) notFound();
  return (
    <AdminPage
      title="Closer CRM"
      description="The CRM is invitation-only and separate from workspace roles. Its Super Admins grant access to closers, writing agents and leaders."
    >
      <CrmBootstrap
        slug={slug}
        configured={crmConfigured()}
        needsSuperAdmin={await crmNeedsSuperAdmin(actor.workspaceId, actor.userId)}
      />
    </AdminPage>
  );
}
