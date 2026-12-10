import { can, listMembers, listWorkflowDuties, listWorkflowTemplates } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { WorkflowsAdmin } from "@/components/admin/workflows-admin";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Workflows" };

export default async function WorkflowsAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "workspace.manage")) notFound();
  const [templates, members, duties] = await Promise.all([
    listWorkflowTemplates(actor, { all: true }),
    listMembers(actor),
    listWorkflowDuties(actor),
  ]);
  return (
    <AdminPage
      title="Workflows"
      description="Request forms people fill in, such as leave or IT support, and who approves them in which order. Requests keep the form and steps they were sent with."
    >
      <WorkflowsAdmin
        slug={slug}
        templates={templates}
        duties={duties}
        people={members.filter((m) => m.role !== "GUEST").map((m) => ({ userId: m.userId, name: m.name }))}
      />
    </AdminPage>
  );
}
