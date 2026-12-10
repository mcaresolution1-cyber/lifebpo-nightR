import { can, workspaceTimeZone } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { WorkflowsPage } from "@/components/ops/workflows";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Workflows" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (actor.role === "GUEST") notFound();
  return (
    <Suspense>
      <WorkflowsPage slug={slug} timeZone={await workspaceTimeZone(actor)} canManage={can(actor, "workspace.manage")} />
    </Suspense>
  );
}
