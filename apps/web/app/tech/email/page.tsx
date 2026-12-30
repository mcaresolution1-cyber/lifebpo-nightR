import { getPlatformMailSettings } from "@teamhub/core";
import type { Metadata } from "next";
import { AdminPage } from "@/components/admin/admin-page";
import { MailServerSettings } from "@/components/tech/mail-server";
import { requireTechAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Email server" };

export default async function TechEmailPage() {
  const tech = await requireTechAdmin();
  const settings = await getPlatformMailSettings(tech);
  return (
    <AdminPage
      title="Email server"
      description="The SMTP server Nightrr sends every workspace's email through: invites, password resets, violation notices, HR emails, shift reminders and digests."
    >
      <MailServerSettings key={settings.updatedAt ?? "new"} initial={settings} />
    </AdminPage>
  );
}
