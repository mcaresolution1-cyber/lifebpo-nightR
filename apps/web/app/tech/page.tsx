import { listAllWorkspaces } from "@teamhub/core";
import type { Metadata } from "next";
import { AdminPage } from "@/components/admin/admin-page";
import { TechWorkspaces } from "@/components/tech/workspaces";
import { requireTechAdmin } from "@/lib/session";

export const metadata: Metadata = { title: "Workspaces" };

export default async function TechHome() {
  const tech = await requireTechAdmin();
  const workspaces = await listAllWorkspaces(tech);
  return (
    <AdminPage
      wide
      title="Workspaces"
      description="Every workspace on this server. Create as many as you need, appoint their Super Admins, open their Admin console, or delete them."
    >
      <TechWorkspaces initial={workspaces} />
    </AdminPage>
  );
}
