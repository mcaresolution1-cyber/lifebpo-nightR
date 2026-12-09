import { CrmOverview } from "@/components/crm/overview";
import { crmPage } from "@/lib/crm-page";

export default async function CrmOverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { role } = await crmPage(slug);
  return <CrmOverview slug={slug} role={role} />;
}
