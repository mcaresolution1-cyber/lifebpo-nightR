import { can, getAnalytics } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { Analytics } from "@/components/admin/analytics";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Analytics" };

export default async function AnalyticsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "analytics.view")) notFound();
  const data = await getAnalytics(actor, 30);
  return (
    <AdminPage
      wide
      title="Analytics"
      description={`Activity counts only, never message content. ${data.scope === "all" ? "Whole workspace." : "Limited to people in your teams."} Days are Pakistan time.`}
    >
      <Analytics slug={slug} initial={data} />
    </AdminPage>
  );
}
