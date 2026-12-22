import { can, getMailSettings, listEmailLog } from "@teamhub/core";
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
  const [settings, log] = await Promise.all([getMailSettings(actor), listEmailLog(actor)]);
  return (
    <AdminPage
      title="Email"
      description="The mail server TeamHub sends from: invites, password resets, attendance violation notices, HR emails, shift reminders and digests."
    >
      <EmailSettings key={settings.updatedAt ?? "new"} slug={slug} initial={settings} log={log} />
    </AdminPage>
  );
}
