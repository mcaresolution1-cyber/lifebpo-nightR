import { can, getWorkspaceEmail, listEmailLog } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { EmailSettings } from "@/components/admin/email-settings";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Email" };

export default async function EmailAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "workspace.manage")) notFound();
  const [settings, log] = await Promise.all([getWorkspaceEmail(actor), listEmailLog(actor)]);
  return (
    <AdminPage
      title="Email"
      description="Which notices this workspace emails, and every email it sent. The mail server is set up by the Tech Administration."
    >
      <EmailSettings slug={slug} initial={settings} log={log} />
    </AdminPage>
  );
}
