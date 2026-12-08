import { can, canManageMember, listHeadcount, scopeOf } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { Headcount } from "@/components/admin/headcount";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Headcount" };

const SCOPE_TEXT: Record<string, string> = {
  all: "Everyone in the workspace.",
  dept: "People in your departments.",
  teams: "People in your teams.",
  team: "People in your teams.",
};

export default async function HeadcountPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "headcount.view")) notFound();
  const rows = await listHeadcount(actor);
  const manage = can(actor, "member.manage");
  return (
    <AdminPage
      wide
      title="Headcount"
      description={`${SCOPE_TEXT[scopeOf(actor, "headcount.view")] ?? ""} Location, extension, campaign, role, status and joining date. Exports are recorded in the audit log.`}
    >
      <Headcount
        slug={slug}
        rows={rows.map((r) => ({ ...r, editable: manage && (r.userId === actor.userId || canManageMember(actor.role, r.role)) }))}
        canExport={can(actor, "headcount.export")}
      />
    </AdminPage>
  );
}
