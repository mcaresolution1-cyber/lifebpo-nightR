import { notFound } from "next/navigation";
import { CrmBoard } from "@/components/crm/crm-board";
import { crmPage } from "@/lib/crm-page";

export default async function CrmLeaderboardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor } = await crmPage(slug);
  // The company's sales board is not part of a partner agency's portal.
  if (actor.agencyId) notFound();
  return <CrmBoard slug={slug} myId={actor.userId} />;
}
