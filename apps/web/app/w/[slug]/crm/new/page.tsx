import { NewApplication } from "@/components/crm/new-application";
import { crmPage } from "@/lib/crm-page";

export default async function NewApplicationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await crmPage(slug, ["CLOSER", "LEADER", "ADMIN", "SUPER_ADMIN"]);
  return <NewApplication slug={slug} />;
}
