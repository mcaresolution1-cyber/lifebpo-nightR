import { LeadList } from "@/components/crm/lead-list";
import { crmPage } from "@/lib/crm-page";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { role } = await crmPage(slug, ["WRITER", "LEADER", "ADMIN", "SUPER_ADMIN"]);
  return <LeadList slug={slug} view="queue" role={role} />;
}
