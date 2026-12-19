import { type Prisma, prisma } from "@teamhub/db";
import { nextSeq } from "../conversations";
import { realtime } from "../events";
import { messageInclude, toMessageDTO } from "../message-dto";
import { crmSettings, productLabel } from "./access";
import { money } from "./types";

/** What a CRM card in chat may carry: the Lead ID, the closer, the carrier and the premium. Nothing else. */
export interface CrmCardMeta {
  type: "crm";
  event: "submitted" | "closed";
  leadId: string;
  closer: string;
  carrier: string | null;
  premiumCents: number | null;
  celebrate: boolean;
  link: string;
}

export function crmCardBody(m: Omit<CrmCardMeta, "type" | "link">): string {
  const head = m.event === "closed" ? (m.celebrate ? "🎉 Deal closed" : "Deal closed") : "New application";
  const parts = [`${head}: ${m.leadId}`, `Closer: ${m.closer}`];
  if (m.carrier) parts.push(m.carrier);
  if (m.premiumCents != null) parts.push(`${money(m.premiumCents)}/mo`);
  return parts.join(" · ");
}

type CardLead = {
  id: string;
  closer: { name: string };
  carrier: { name: string } | null;
  /** The primary carrier's product, when chosen (the card names it the way the dropdown does). */
  plan?: { name: string; carrier: { name: string } } | null;
  monthlyPremiumCents: number | null;
};

/** Posts a card in the workspace's restricted CRM channel, when one is set. */
export async function postCrmCard(workspaceId: string, slug: string, event: CrmCardMeta["event"], lead: CardLead) {
  const settings = await crmSettings(workspaceId);
  if (!settings.channelId) return;
  const channel = await prisma.conversation.findFirst({
    where: { id: settings.channelId, workspaceId, kind: "CHANNEL", visibility: "PRIVATE", archivedAt: null },
  });
  if (!channel) return;
  const meta: CrmCardMeta = {
    type: "crm",
    event,
    leadId: lead.id,
    closer: lead.closer.name,
    carrier: lead.plan ? productLabel(lead.plan.carrier.name, lead.plan.name) : (lead.carrier?.name ?? null),
    premiumCents: lead.monthlyPremiumCents,
    celebrate: event === "closed" && settings.celebrate,
    link: `/w/${slug}/crm?lead=${encodeURIComponent(lead.id)}`,
  };
  const msg = await prisma.$transaction(async (tx) => {
    const seq = await nextSeq(tx, channel.id);
    const m = await tx.message.create({
      data: {
        conversationId: channel.id,
        seq,
        senderId: null,
        clientMsgId: `crm:${event}:${lead.id}:${seq}`,
        kind: "SYSTEM",
        body: crmCardBody(meta),
        meta: meta as unknown as Prisma.InputJsonValue,
      },
      include: messageInclude,
    });
    await tx.conversation.update({ where: { id: channel.id }, data: { lastMessageAt: m.createdAt } }).catch(() => {});
    return toMessageDTO(m);
  });
  realtime().toConversation(channel.id, "message:new", msg);
}
