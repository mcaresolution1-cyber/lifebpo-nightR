import { leaderboardTeams } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LeaderboardPage } from "@/components/ops/leaderboard";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Leaderboard" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (actor.role === "GUEST") notFound();
  return <LeaderboardPage slug={slug} teams={await leaderboardTeams(actor)} />;
}
