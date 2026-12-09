import { adminListChannels, can, listMembers } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdminPage } from "@/components/admin/admin-page";
import { ChannelsAdmin } from "@/components/admin/channels-admin";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Channels and groups" };

export default async function ChannelsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  if (!can(actor, "channel.manage.any")) notFound();
  const [channels, members] = await Promise.all([adminListChannels(actor), listMembers(actor)]);
  return (
    <AdminPage
      wide
      title="Channels and groups"
      description="Create channels and private groups, choose who is in them and who can add people. Messages stay private: this page only shows names and members."
    >
      <ChannelsAdmin
        slug={slug}
        channels={channels}
        people={members.map(({ userId, name, email, image, role, jobTags, customStatus }) => ({
          userId,
          name,
          email,
          image,
          role,
          jobTags,
          customStatus,
        }))}
      />
    </AdminPage>
  );
}
