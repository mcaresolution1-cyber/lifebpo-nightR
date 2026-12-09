import { can, scopeOf, teamOptions } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AttendancePage } from "@/components/ops/attendance";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Attendance" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "attendance.manage")) notFound();
  const scope = scopeOf(actor, "attendance.manage");
  const canManage = scope !== "self" && scope !== "assigned";
  return (
    <AttendancePage
      slug={slug}
      canManage={canManage}
      canEditShifts={scope === "all"}
      isOwner={actor.role === "OWNER"}
      teams={canManage ? (await teamOptions(actor)).map(({ id, name }) => ({ id, name })) : []}
    />
  );
}
