import { listMembers } from "@teamhub/core";
import type { Metadata } from "next";
import { MemberList } from "@/components/shell/directory-panel";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const members = await listMembers(await requireActor(slug));
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col gap-4 p-6">
      <h2 className="text-xl font-semibold">People</h2>
      <MemberList members={members} />
    </div>
  );
}
