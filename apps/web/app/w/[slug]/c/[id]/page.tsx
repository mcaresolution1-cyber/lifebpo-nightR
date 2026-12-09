import { can, DomainError, getConversationSummary, listMembers, scopeOf } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConversationView } from "@/components/chat/conversation-view";
import { requireActor, requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Chat" };

export default async function ConversationPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [user, actor] = await Promise.all([requireUser(), requireActor(slug)]);
  let summary;
  try {
    summary = await getConversationSummary(actor, id);
  } catch (e) {
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const members = await listMembers(actor);
  return (
    <ConversationView
      key={id}
      initial={summary}
      members={members.map(({ userId, name, email, image, role, jobTags, customStatus }) => ({
        userId,
        name,
        email,
        image,
        role,
        jobTags,
        customStatus,
      }))}
      myName={user.name}
      canAnnounce={can(actor, "announcement.post")}
      canModerate={scopeOf(actor, "message.delete.any") === "all"}
      isWorkspaceManager={can(actor, "member.manage") || can(actor, "channel.manage.any")}
      canAddToChannels={can(actor, "channel.members.add")}
    />
  );
}
