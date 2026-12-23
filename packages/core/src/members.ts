import { toStatusDTO } from "./notifications";
import { jobTagsSchema } from "./job-titles";
import { prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { canAssignRole, canManageMember, ROLES } from "./permissions";
import { dropFromCall } from "./calls";

/** People directory: every active member can see names, roles and job tags of colleagues. */
export async function listMembers(actor: Actor, opts: { includeDeactivated?: boolean } = {}) {
  const showDeactivated = opts.includeDeactivated === true;
  if (showDeactivated) assertCan(actor, "member.manage");
  const rows = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      ...(showDeactivated ? {} : { status: "ACTIVE" }),
      // A partner agency's people see only their own agency, not the company's staff list.
      ...(actor.agencyId ? { agencyId: actor.agencyId } : {}),
    },
    include: {
      agency: { select: { name: true } },
      user: {
        select: { id: true, name: true, email: true, image: true, statusEmoji: true, statusText: true, statusExpiresAt: true },
      },
    },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((m) => ({
    customStatus: toStatusDTO(m.user),
    memberId: m.id,
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    image: m.user.image,
    role: m.role,
    jobTags: m.jobTags,
    status: m.status,
    agencyName: m.agency?.name ?? null,
  }));
}

async function loadManagedMember(actor: Actor, userId: string) {
  assertCan(actor, "member.manage");
  if (userId === actor.userId) throw forbidden("You cannot change your own membership.");
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
  });
  if (!member) throw notFound("Member not found.");
  if (!canManageMember(actor.role, member.role)) throw forbidden("You can only manage people below your role.");
  return member;
}

export async function changeMemberRole(actor: Actor, userId: string, role: Role) {
  if (!z.enum(ROLES).safeParse(role).success) throw invalid("Unknown role.");
  const member = await loadManagedMember(actor, userId);
  if (!canAssignRole(actor.role, role)) throw forbidden("You can only assign roles below your own.");
  // Partner agency people stay guests: a role would open the company's workspace to them.
  if (member.agencyId)
    throw forbidden("People of a partner agency keep the Guest role. Manage them under Admin console → Agencies.");
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.update({ where: { id: member.id }, data: { role } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "member.role_changed",
      targetType: "user",
      targetId: userId,
      ip: actor.ip,
      meta: { from: member.role, to: role },
    });
  });
}

export async function setMemberActive(actor: Actor, userId: string, active: boolean) {
  const member = await loadManagedMember(actor, userId);
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.update({
      where: { id: member.id },
      data: active ? { status: "ACTIVE", deactivatedAt: null } : { status: "DEACTIVATED", deactivatedAt: new Date() },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: active ? "member.reactivated" : "member.deactivated",
      targetType: "user",
      targetId: userId,
      ip: actor.ip,
    });
  });
  // Live sockets follow the change at once: drop (or restore) this workspace's conversation rooms.
  const convs = await prisma.conversationMember.findMany({
    where: { userId, conversation: { workspaceId: actor.workspaceId } },
    select: { conversationId: true },
  });
  for (const { conversationId } of convs) {
    if (active) realtime().joinConversation([userId], conversationId);
    else {
      realtime().leaveConversation([userId], conversationId);
      dropFromCall(conversationId, userId);
      realtime().toUsers([userId], "conversation:removed", { conversationId });
    }
  }
}

/** Signs the member out on every device. */
export async function resetMemberSessions(actor: Actor, userId: string) {
  await loadManagedMember(actor, userId);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.session.deleteMany({ where: { userId } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "member.sessions_reset",
      targetType: "user",
      targetId: userId,
      ip: actor.ip,
      meta: { sessions: count },
    });
  });
  realtime().toUsers([userId], "session:revoked", undefined);
}

export async function setMemberJobTags(actor: Actor, userId: string, tags: string[]) {
  const parsed = jobTagsSchema.safeParse(tags);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid job titles.");
  assertCan(actor, "member.manage");
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
  });
  if (!member) throw notFound("Member not found.");
  if (userId !== actor.userId && !canManageMember(actor.role, member.role)) throw forbidden();
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.update({ where: { id: member.id }, data: { jobTags: parsed.data } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "member.job_tags_changed",
      targetType: "user",
      targetId: userId,
      ip: actor.ip,
      meta: { tags: parsed.data },
    });
  });
}
