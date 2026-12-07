import { can, canAssignRole, listMembers, listMyWorkspaces, ROLE_LABEL, ROLES } from "@teamhub/core";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { requireActor, requireUser } from "@/lib/session";

export default async function WorkspaceLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser();
  const actor = await requireActor(slug);
  const [workspaces, members] = await Promise.all([listMyWorkspaces(user.id), listMembers(actor)]);
  const current = workspaces.find((w) => w.slug === slug);
  if (!current) notFound();

  const inviteRoles = ROLES.filter(
    (r) => canAssignRole(actor.role, r) && can(actor, r === "GUEST" ? "member.invite.guest" : "member.invite"),
  ).map((r) => ({ value: r, label: ROLE_LABEL[r] }));

  return (
    <AppShell
      workspaces={workspaces}
      current={current}
      user={{ id: user.id, name: user.name, email: user.email, image: user.image ?? null }}
      roleLabel={ROLE_LABEL[actor.role]}
      members={members.map(({ userId, name, email, image, role, jobTags }) => ({ userId, name, email, image, role, jobTags }))}
      permissions={{
        invite: can(actor, "member.invite"),
        inviteGuest: can(actor, "member.invite.guest"),
        manageMembers: can(actor, "member.manage"),
        createWorkspace: workspaces.some((w) => w.role === "OWNER"),
      }}
      inviteRoles={inviteRoles}
    >
      {children}
    </AppShell>
  );
}
