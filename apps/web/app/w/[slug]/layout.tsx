import {
  agencyBrandOf,
  assistantAvailable,
  callsEnabled,
  can,
  canAssignRole,
  getStorage,
  hasCrmAccess,
  listMembers,
  listMyConversations,
  listMyWorkspaces,
  ROLE_LABEL,
  ROLES,
  shiftGate,
  workspaceBots,
  workspaceTimeZone,
} from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminSections } from "@/lib/admin-sections";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { ChatProvider } from "@/lib/chat/realtime-provider";
import { MonitoringProvider } from "@/components/ops/monitoring";
import { ShiftGate } from "@/components/shell/shift-gate";
import { requireActor, requireUser } from "@/lib/session";
import { Splash } from "@/components/shell/splash";
import { TechQueryProvider } from "@/components/tech/query-provider";
import { TechShell } from "@/components/tech/tech-shell";
import { prisma } from "@teamhub/db";

/** A partner agency's people see the agency's name in the browser tab, not the company's. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const brand = await requireActor(slug)
    .then(agencyBrandOf)
    .catch(() => null);
  return brand ? { title: { template: `%s · ${brand.name}`, default: brand.name }, applicationName: brand.name } : {};
}

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const actor = await requireActor(slug);
  if (actor.tech) {
    // The Tech Administration: only the Admin console (requireActor allows nothing else), in its own frame.
    const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { name: true, slug: true } });
    return (
      <TechShell email={user.email} workspace={ws}>
        <TechQueryProvider>{children}</TechQueryProvider>
      </TechShell>
    );
  }
  const [workspaces, members, conversations, bots, assistant, crm, gate, timeZone, brand] = await Promise.all([
    listMyWorkspaces(user.id),
    listMembers(actor),
    listMyConversations(actor),
    workspaceBots(actor.workspaceId),
    assistantAvailable(actor),
    hasCrmAccess(actor),
    shiftGate(actor),
    workspaceTimeZone(actor),
    agencyBrandOf(actor),
  ]);
  const current = workspaces.find((w) => w.slug === slug);
  if (!current) notFound();

  const inviteRoles = ROLES.filter(
    (r) => canAssignRole(actor.role, r) && can(actor, r === "GUEST" ? "member.invite.guest" : "member.invite"),
  ).map((r) => ({ value: r, label: ROLE_LABEL[r] }));

  const adminHome = adminSections(actor)[0];
  const names = Object.fromEntries([...bots, ...members].map((m) => [m.userId, m.name]));
  const g = {
    apiKey: process.env.GOOGLE_PICKER_API_KEY,
    clientId: process.env.GOOGLE_CLIENT_ID,
    appId: process.env.GOOGLE_PICKER_APP_ID,
  };

  return (
    <ChatProvider
      slug={slug}
      myId={user.id}
      names={names}
      realtimeUrl={process.env.REALTIME_PUBLIC_URL ?? ""}
      perms={{ mentionChannel: can(actor, "mention.channel"), mentionAll: can(actor, "mention.all") }}
      uploadsEnabled={getStorage() !== null}
      callsEnabled={callsEnabled()}
      botIds={bots.map((b) => b.userId)}
      assistant={assistant}
      drivePicker={g.apiKey && g.clientId && g.appId ? { apiKey: g.apiKey, clientId: g.clientId, appId: g.appId } : null}
    >
      {brand ? null : <Splash />}
      <ShiftGate slug={slug} timeZone={timeZone} initial={gate}>
        <MonitoringProvider slug={slug}>
          <AppShell
            workspaces={workspaces}
            current={current}
            user={{ id: user.id, name: user.name, email: user.email, image: user.image ?? null }}
            roleLabel={actor.agencyId ? (actor.agencyManager ? "Agency manager" : "Writing agent") : ROLE_LABEL[actor.role]}
            members={members.map(({ userId, name, email, image, role, jobTags, customStatus }) => ({
              userId,
              name,
              email,
              image,
              role,
              jobTags,
              customStatus,
            }))}
            permissions={{
              invite: can(actor, "member.invite"),
              inviteGuest: can(actor, "member.invite.guest"),
              manageMembers: can(actor, "member.manage"),
              createWorkspace: workspaces.some((w) => w.role === "OWNER"),
              createPublicChannel: can(actor, "channel.create.public"),
              createPrivateChannel: can(actor, "channel.create.private"),
              startGroup: can(actor, "group.create"),
              postAnnouncements: can(actor, "announcement.post"),
              attendance: can(actor, "attendance.manage"),
              leaderboard: actor.role !== "GUEST",
              workflows: actor.role !== "GUEST",
              // Everyone on the team sees the CRM in the menu; it opens only with their own access key.
              crm: crm || actor.role !== "GUEST",
              adminHref: adminHome ? `/w/${slug}/admin/${adminHome.slug}` : null,
            }}
            conversations={conversations}
            inviteRoles={inviteRoles}
            timeZone={timeZone}
            portal={brand ? { name: brand.name, color: brand.color } : null}
          >
            {/* data-portal: loaders inside an agency's portal show no company branding. */}
            <div className="contents" data-portal={brand ? "" : undefined}>
              {children}
            </div>
          </AppShell>
        </MonitoringProvider>
      </ShiftGate>
    </ChatProvider>
  );
}
