"use server";

import {
  changeMemberRole,
  createInvite,
  createWorkspace,
  deleteWorkspace,
  importInvites,
  invalid,
  resetMemberSessions,
  revokeInvite,
  setMemberActive,
  setMemberJobTags,
} from "@teamhub/core";
import { prisma, type Role } from "@teamhub/db";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionResult, runAction } from "@/lib/action-result";
import { env } from "@/lib/env";
import { mailReady, sendMail, simpleHtml } from "@/lib/mailer";
import { clientIp, requireActor, requireUser } from "@/lib/session";

/** Emails an invite link if mail is set up. Returns whether it was delivered. */
async function emailInvite(actor: { workspaceId: string; userId: string }, to: string, link: string): Promise<boolean> {
  if (!(await mailReady(actor.workspaceId))) return false;
  const [workspace, inviter] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { name: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { name: true } }),
  ]);
  try {
    const { delivered } = await sendMail(
      {
        to,
        subject: `${inviter.name} invited you to ${workspace.name} on ${env.appName}`,
        text: `${inviter.name} invited you to join ${workspace.name} on ${env.appName}.\n\nCreate your account: ${link}\n\nThis link expires in 7 days.`,
        html: simpleHtml(
          `Join ${workspace.name}`,
          `${inviter.name} invited you to join ${workspace.name}. The link expires in 7 days.`,
          { label: "Accept invite", url: link },
        ),
      },
      { workspaceId: actor.workspaceId, kind: "invite", createdById: actor.userId },
    );
    return delivered;
  } catch (e) {
    console.error("Invite email failed", e);
    return false;
  }
}

/** Bulk import from a people CSV: invites every valid row and emails the links. */
export async function importMembersAction(
  slug: string,
  csv: string,
): Promise<ActionResult<{ invited: { email: string; link: string; emailed: boolean }[]; skipped: number }>> {
  return runAction(async () => {
    const actor = await requireActor(slug);
    const { invites, skipped } = await importInvites(actor, csv);
    const invited = [];
    for (const invite of invites) {
      const link = `${env.appUrl}/invite/${invite.token}`;
      invited.push({ email: invite.email, link, emailed: await emailInvite(actor, invite.email, link) });
    }
    revalidatePath(`/w/${slug}/admin/members`);
    return { invited, skipped: skipped.length };
  });
}

export async function inviteMemberAction(
  slug: string,
  input: { email: string; role: Role },
): Promise<ActionResult<{ link: string; emailed: boolean; email: string }>> {
  return runAction(async () => {
    const actor = await requireActor(slug);
    const invite = await createInvite(actor, input);
    const link = `${env.appUrl}/invite/${invite.token}`;
    const emailed = await emailInvite(actor, invite.email, link);
    revalidatePath(`/w/${slug}/admin/members`);
    return { link, emailed, email: invite.email };
  });
}

export async function revokeInviteAction(slug: string, inviteId: string): Promise<ActionResult> {
  return runAction(async () => {
    await revokeInvite(await requireActor(slug), inviteId);
    revalidatePath(`/w/${slug}/admin/members`);
    return undefined;
  });
}

export async function changeRoleAction(slug: string, userId: string, role: Role): Promise<ActionResult> {
  return runAction(async () => {
    await changeMemberRole(await requireActor(slug), userId, role);
    revalidatePath(`/w/${slug}`, "layout");
    return undefined;
  });
}

export async function setActiveAction(slug: string, userId: string, active: boolean): Promise<ActionResult> {
  return runAction(async () => {
    await setMemberActive(await requireActor(slug), userId, active);
    revalidatePath(`/w/${slug}`, "layout");
    return undefined;
  });
}

export async function resetSessionsAction(slug: string, userId: string): Promise<ActionResult> {
  return runAction(async () => {
    await resetMemberSessions(await requireActor(slug), userId);
    return undefined;
  });
}

export async function setJobTagsAction(slug: string, userId: string, tags: string[]): Promise<ActionResult> {
  return runAction(async () => {
    await setMemberJobTags(await requireActor(slug), userId, tags);
    revalidatePath(`/w/${slug}`, "layout");
    return undefined;
  });
}

const profileSchema = z.object({ name: z.string().trim().min(2, "Name is too short.").max(80, "Name is too long.") });

export async function updateProfileAction(slug: string, input: { name: string }): Promise<ActionResult> {
  return runAction(async () => {
    const user = await requireUser();
    await requireActor(slug);
    const parsed = profileSchema.safeParse(input);
    if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid name.");
    await prisma.user.update({ where: { id: user.id }, data: { name: parsed.data.name } });
    revalidatePath(`/w/${slug}`, "layout");
    return undefined;
  });
}

export async function createWorkspaceAction(input: { name: string; slug: string }): Promise<ActionResult<{ slug: string }>> {
  return runAction(async () => {
    const user = await requireUser();
    const ws = await createWorkspace(user.id, input, { ip: await clientIp() });
    return { slug: ws.slug };
  });
}

/** Deletes this workspace (Owner only, confirmed by typing its URL). The caller then goes to another workspace. */
export async function deleteWorkspaceAction(slug: string, confirmSlug: string): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireActor(slug);
    await deleteWorkspace({ ...actor, ip: await clientIp() }, confirmSlug);
    return undefined;
  });
}
