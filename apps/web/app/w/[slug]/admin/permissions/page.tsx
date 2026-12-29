import { can, getPermissionMatrix } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { PermissionMatrix } from "@/components/admin/permission-matrix";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Permissions" };

export default async function PermissionsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "permissions.manage") && !can(actor, "audit.view")) notFound();
  return (
    <AdminPage
      wide
      title="Permissions"
      description="What each role may do. Ticked boxes are allowed; the note under a tick says how far it reaches. Changes apply at once and are written to the audit log. A Super Admin always keeps member, permission and workspace management."
    >
      <PermissionMatrix slug={slug} initial={await getPermissionMatrix(actor)} />
    </AdminPage>
  );
}
