import { ApplicationForm } from "@/components/crm/application-form";
import { crmPage } from "@/lib/crm-page";

export default async function ApplyPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  await crmPage(slug);
  return <ApplicationForm slug={slug} id={decodeURIComponent(id)} />;
}
