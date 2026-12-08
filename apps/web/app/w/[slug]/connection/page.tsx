import type { Metadata } from "next";
import { ConnectionCheck } from "@/components/settings/connection-check";
import { getT } from "@/lib/i18n/server";
import { requireActor } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("Connection check") };
}

export default async function ConnectionPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireActor((await params).slug);
  const t = await getT();
  return (
    <div className="mx-auto grid max-w-2xl gap-4 p-6">
      <div>
        <h2 className="text-xl font-semibold">{t("Connection check")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("If messages are slow, missing or not sending, run these checks and share the report with your admin.")}
        </p>
      </div>
      <ConnectionCheck />
    </div>
  );
}
