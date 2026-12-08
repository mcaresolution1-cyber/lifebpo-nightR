import { assistantSettings, botChannelOptions, can, listBots } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { IntegrationsAdmin } from "@/components/admin/integrations-admin";
import { env } from "@/lib/env";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Integrations" };

export default async function IntegrationsAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "workspace.manage")) notFound();
  const [bots, channels, assistant] = await Promise.all([listBots(actor), botChannelOptions(actor), assistantSettings(actor)]);
  return (
    <AdminPage
      title="Integrations"
      description="The optional AI assistant, and bots. Bots connect other systems (dialer, CRM, monitoring) to chat: they post through an API token or webhook URL, hear about new messages in their channels, and answer slash commands."
    >
      <IntegrationsAdmin
        slug={slug}
        appUrl={env.appUrl.replace(/\/$/, "")}
        bots={bots}
        channels={channels}
        assistant={assistant}
      />
    </AdminPage>
  );
}
