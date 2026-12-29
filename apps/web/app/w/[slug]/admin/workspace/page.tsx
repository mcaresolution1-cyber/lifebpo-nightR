import { prisma } from "@teamhub/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { DeleteWorkspace } from "@/components/admin/delete-workspace";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Workspace" };

export default async function WorkspaceAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (actor.role !== "OWNER") notFound();
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: actor.workspaceId },
    select: { name: true, slug: true, _count: { select: { members: true } } },
  });
  return (
    <AdminPage title="Workspace" description="Settings only the workspace owner can change.">
      <DeleteWorkspace slug={ws.slug} name={ws.name} members={ws._count.members} />
    </AdminPage>
  );
}
