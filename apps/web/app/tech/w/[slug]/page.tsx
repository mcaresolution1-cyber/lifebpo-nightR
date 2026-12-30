import { DomainError, techWorkspaceDetail } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { TechWorkspaceDetailView } from "@/components/tech/workspace-detail";
import { requireTechAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Workspace" };

export default async function TechWorkspacePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const tech = await requireTechAdmin();
  const detail = await techWorkspaceDetail(tech, slug).catch((e: unknown) => {
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  return (
    <AdminPage title={detail.name} description={`/w/${detail.slug} · Super Admins and the workspace itself.`}>
      <TechWorkspaceDetailView detail={detail} />
    </AdminPage>
  );
}
