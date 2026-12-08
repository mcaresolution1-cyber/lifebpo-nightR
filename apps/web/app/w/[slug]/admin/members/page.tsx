import { can, listMembers, listPendingInvites } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ImportMembers } from "@/components/admin/import-members";
import { MembersAdmin } from "@/components/admin/members-admin";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Members and invites" };

export default async function MembersAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  const canManage = can(actor, "member.manage");
  const canInvite = can(actor, "member.invite");
  if (!canManage && !canInvite) notFound();

  const [members, invites] = await Promise.all([
    listMembers(actor, { includeDeactivated: canManage }),
    canInvite ? listPendingInvites(actor) : Promise.resolve(null),
  ]);

  return (
    <div className="mx-auto grid max-w-4xl gap-6 p-6">
      <div>
        <h2 className="text-xl font-semibold">Members and invites</h2>
        <p className="text-sm text-muted-foreground">
          {canManage
            ? "Change roles, add job titles, sign people out or deactivate them. Every change is written to the audit log."
            : "See and revoke the invites you can manage."}
        </p>
      </div>
      {canInvite ? <ImportMembers slug={slug} /> : null}
      <MembersAdmin
        slug={slug}
        actorId={actor.userId}
        actorRole={actor.role}
        canManage={canManage}
        members={members}
        invites={
          invites?.map((i) => ({
            id: i.id,
            email: i.email,
            role: i.role,
            expiresAt: i.expiresAt.toISOString(),
            invitedBy: i.invitedBy?.name ?? null,
          })) ?? null
        }
      />
    </div>
  );
}
