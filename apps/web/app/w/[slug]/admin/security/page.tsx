import { can, getSecuritySettings } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { SecuritySettings } from "@/components/admin/security-settings";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Security" };

export default async function SecurityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "workspace.manage")) notFound();
  return (
    <AdminPage
      title="Security"
      description="Data retention, approved networks, and channels with restrictions. Every change is written to the audit log."
    >
      <SecuritySettings slug={slug} initial={await getSecuritySettings(actor)} canRetention={can(actor, "audit.view")} />
    </AdminPage>
  );
}
