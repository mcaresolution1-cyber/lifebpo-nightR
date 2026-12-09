import { prisma } from "@teamhub/db";
import { CrmSettingsPage } from "@/components/crm/crm-settings";
import { crmPage } from "@/lib/crm-page";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { actor } = await crmPage(slug, ["ADMIN", "SUPER_ADMIN"]);
  const channels = await prisma.conversation.findMany({
    where: { workspaceId: actor.workspaceId, kind: "CHANNEL", visibility: "PRIVATE", archivedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return <CrmSettingsPage slug={slug} channels={channels.map((c) => ({ id: c.id, name: c.name ?? "" }))} />;
}
