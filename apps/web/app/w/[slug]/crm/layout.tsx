import { agencyBrandOf, can, crmGate, crmSettings, listMembers, scopeOf } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CrmGate } from "@/components/crm/crm-gate";
import { CrmShell } from "@/components/crm/crm-shell";
import { hasAccountPassword, isRecentSignIn } from "@/lib/crm";
import { getSession, requireActor, requireUser } from "@/lib/session";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const partner = await requireActor(slug)
    .then((a) => !!a.agencyId)
    .catch(() => false);
  // In a partner agency's portal the tab reads "CRM · <Agency>".
  return { title: partner ? "CRM" : "Closer CRM", robots: { index: false } };
}

/**
 * Everyone on the team (not guests) sees the CRM's key screen; it opens only for people an admin gave a private access
 * key, who enter it once and choose a PIN, then unlock with the PIN on each device and after the idle timeout. Without
 * a key, no CRM data or API is reachable.
 */
export default async function CrmLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, actor, session] = await Promise.all([requireUser(), requireActor(slug), getSession()]);
  const gate = await crmGate(actor, session!.session.id);
  const brand = await agencyBrandOf(actor);
  // Guests have no CRM; a partner agency's people see the key screen until a CRM admin gives them their key.
  if (gate.state === "none" && actor.role === "GUEST" && !brand) notFound();
  if (gate.state !== "open")
    return (
      <CrmGate
        slug={slug}
        state={gate.state}
        name={user.name}
        email={user.email}
        hasPassword={await hasAccountPassword(user.id)}
        recentSignIn={isRecentSignIn(session!.session.createdAt)}
        brand={brand ? { name: brand.name, color: brand.color } : null}
      />
    );
  if (!gate.role) notFound();
  const [settings, members] = await Promise.all([crmSettings(actor.workspaceId), listMembers(actor)]);
  return (
    <CrmShell
      slug={slug}
      role={gate.role}
      idleMinutes={settings.idleMinutes}
      portal={brand ? { name: brand.name, color: brand.color, manager: !!actor.agencyManager } : null}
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
