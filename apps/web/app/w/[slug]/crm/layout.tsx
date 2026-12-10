import { can, crmGate, crmSettings, listMembers, scopeOf } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CrmGate } from "@/components/crm/crm-gate";
import { CrmShell } from "@/components/crm/crm-shell";
import { hasAccountPassword, isRecentSignIn } from "@/lib/crm";
import { getSession, requireActor, requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Closer CRM", robots: { index: false } };

/**
 * The CRM exists only for people an admin invited. Everyone else gets a 404; invited people must unlock it on
 * each device (access code the first time, then their PIN) and again after the idle timeout.
 */
export default async function CrmLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, actor, session] = await Promise.all([requireUser(), requireActor(slug), getSession()]);
  const gate = await crmGate(actor, session!.session.id);
  if (gate.state === "none" || !gate.role) notFound();
  if (gate.state !== "open")
    return (
      <CrmGate
        slug={slug}
        state={gate.state}
        name={user.name}
        email={user.email}
        hasPassword={await hasAccountPassword(user.id)}
        recentSignIn={isRecentSignIn(session!.session.createdAt)}
      />
    );
  const [settings, members] = await Promise.all([crmSettings(actor.workspaceId), listMembers(actor)]);
  return (
    <CrmShell
      slug={slug}
      role={gate.role}
      idleMinutes={settings.idleMinutes}
      chat={{
        members: members.map(({ userId, name, email, image, role, jobTags, customStatus }) => ({
          userId,
          name,
          email,
          image,
          role,
          jobTags,
          customStatus,
        })),
        myName: user.name,
        canAnnounce: can(actor, "announcement.post"),
        canModerate: scopeOf(actor, "message.delete.any") === "all",
        isWorkspaceManager: can(actor, "member.manage") || can(actor, "channel.manage.any"),
        canAddToChannels: can(actor, "channel.members.add"),
      }}
    >
      {children}
    </CrmShell>
  );
}
