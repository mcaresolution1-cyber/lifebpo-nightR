import { notFound } from "next/navigation";
import { LeadList } from "@/components/crm/lead-list";
import { crmPage } from "@/lib/crm-page";

/** A partner agency's manager: the agency's queue (leads to share out) and all of its open leads. */
export default async function AgencyLeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ all?: string }>;
}) {
  const { slug } = await params;
  const { actor, role } = await crmPage(slug, ["WRITER"]);
  if (!actor.agencyId || !actor.agencyManager) notFound();
  const { all } = await searchParams;
  return <LeadList slug={slug} view={all ? "agency" : "pool"} role={role} />;
}
