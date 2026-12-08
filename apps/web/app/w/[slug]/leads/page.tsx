import { can, listMembers, piiConfigured, workspaceTimeZone } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LeadsPage } from "@/components/ops/leads";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Leads" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "lead.manage") || !piiConfigured()) notFound();
  const [members, timeZone] = await Promise.all([listMembers(actor), workspaceTimeZone(actor)]);
  return (
    <Suspense>
      <LeadsPage
        slug={slug}
        myId={actor.userId}
        timeZone={timeZone}
        people={members.filter((m) => m.role !== "GUEST").map((m) => ({ id: m.userId, name: m.name }))}
        canExport={can(actor, "data.export")}
        canExportPii={can(actor, "lead.pii.view")}
      />
    </Suspense>
  );
}
