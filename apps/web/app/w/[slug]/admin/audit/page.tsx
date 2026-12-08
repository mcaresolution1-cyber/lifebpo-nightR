import { can, listAuditEvents, listMembers } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { AuditLog } from "@/components/admin/audit-log";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "audit.view")) notFound();
  const [first, members] = await Promise.all([
    listAuditEvents(actor, {}),
    listMembers(actor, { includeDeactivated: can(actor, "member.manage") }),
  ]);
  return (
    <AdminPage
      wide
      title="Audit log"
      description="Every admin action, sign-in change, export and moderation, newest first. Entries can't be edited or deleted, and each one is chained to the one before it, so any tampering is detectable."
    >
      <AuditLog
        slug={slug}
        initial={first}
        people={members.map((m) => ({ userId: m.userId, name: m.name }))}
        canExport={can(actor, "data.export")}
      />
    </AdminPage>
  );
}
