import { CrmBoard } from "@/components/crm/crm-board";
import { crmPage } from "@/lib/crm-page";

export default async function CrmLeaderboardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor } = await crmPage(slug);
  return <CrmBoard slug={slug} myId={actor.userId} />;
}
