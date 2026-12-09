import type { Metadata } from "next";
import { ConnectionCheck } from "@/components/settings/connection-check";
import { getT } from "@/lib/i18n/server";
import { requireActor } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("Connection check") };
}

export default async function ConnectionPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireActor((await params).slug);
  const t = await getT();
  return (
    <Page size="narrow">
      <PageHeader
        title={t("Connection check")}
        description={t("If messages are slow, missing or not sending, run these checks and share the report with your admin.")}
      />
      <ConnectionCheck />
    </Page>
  );
}
