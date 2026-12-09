import { LeadList } from "@/components/crm/lead-list";
import { crmPage } from "@/lib/crm-page";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { role } = await crmPage(slug, ["CLOSER", "LEADER"]);
  return <LeadList slug={slug} view="mine" role={role} />;
}
