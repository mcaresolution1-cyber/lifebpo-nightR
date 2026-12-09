import { listMembers } from "@teamhub/core";
import type { Metadata } from "next";
import { MemberList } from "@/components/shell/directory-panel";
import { requireActor } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const members = await listMembers(await requireActor(slug));
  return (
    <Page className="h-full">
      <PageHeader title="People" />
      <MemberList members={members} />
    </Page>
  );
}
