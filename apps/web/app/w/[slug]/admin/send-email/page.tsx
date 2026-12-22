import { can, hrEmailAudience, listHrEmails, mailReady } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { HrEmail } from "@/components/admin/hr-email";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Send email" };

export default async function SendEmailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "email.send")) notFound();
  const [audience, history, ready] = await Promise.all([
    hrEmailAudience(actor),
    listHrEmails(actor),
    mailReady(actor.workspaceId),
  ]);
  return (
    <AdminPage
      title="Send email"
      description="Email people, teams or everyone from the company's mail server: announcements, policy changes, warnings."
    >
      <HrEmail slug={slug} audience={audience} history={history} ready={ready} />
    </AdminPage>
  );
}
