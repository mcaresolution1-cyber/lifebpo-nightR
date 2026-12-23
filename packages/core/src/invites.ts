import { prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { isCompanyEmail, normalizeEmail } from "./email-policy";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { canAssignRole, ROLES } from "./permissions";
import { applyInviteProfile } from "./import";
import { generateToken, hashToken } from "./tokens";

export const INVITE_TTL_DAYS = 7;

export const createInviteInput = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  role: z.enum(ROLES).default("AGENT"),
});
export type CreateInviteInput = z.input<typeof createInviteInput>;

export interface CreatedInvite {
  id: string;
  email: string;
  role: Role;
  expiresAt: Date;
  /** Raw token: shown once, emailed, never stored. */
  token: string;
}

export async function createInvite(actor: Actor, input: CreateInviteInput): Promise<CreatedInvite> {
  const parsed = createInviteInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid invite.");
  const email = normalizeEmail(parsed.data.email);
  const role = parsed.data.role;

  assertCan(actor, role === "GUEST" ? "member.invite.guest" : "member.invite");
  if (!canAssignRole(actor.role, role)) throw forbidden("You can only invite people to roles below your own.");
  if (!isCompanyEmail(email)) throw invalid("Only company email addresses can be invited.");

  const existing = await prisma.workspaceMember.findFirst({
    where: { workspaceId: actor.workspaceId, user: { email } },
  });
  if (existing) {
    throw conflict(
      existing.status === "ACTIVE" ? "That person is already a member." : "That person was deactivated. Reactivate them instead.",
    );
  }

  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

  const invite = await prisma.$transaction(async (tx) => {
    // Only one live invite per email: revoke older pending ones.
    await tx.invite.updateMany({
      where: { workspaceId: actor.workspaceId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const created = await tx.invite.create({
      data: { workspaceId: actor.workspaceId, email, role, tokenHash: hashToken(token), invitedById: actor.userId, expiresAt },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "invite.created",
      targetType: "invite",
      targetId: created.id,
      ip: actor.ip,
      meta: { email, role },
    });
    return created;
  });

  return { id: invite.id, email, role, expiresAt, token };
}

export async function listPendingInvites(actor: Actor) {
  assertCan(actor, "member.invite");
  return prisma.invite.findMany({
    where: { workspaceId: actor.workspaceId, agencyId: null, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true, invitedBy: { select: { name: true } } },
  });
}

export async function revokeInvite(actor: Actor, inviteId: string): Promise<void> {
  assertCan(actor, "member.invite");
  await prisma.$transaction(async (tx) => {
    const invite = await tx.invite.findFirst({
      where: { id: inviteId, workspaceId: actor.workspaceId, acceptedAt: null, revokedAt: null },
    });
    if (!invite) throw notFound("Invite not found.");
    if (!canAssignRole(actor.role, invite.role)) throw forbidden();
    await tx.invite.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "invite.revoked",
      targetType: "invite",
      targetId: invite.id,
      ip: actor.ip,
      meta: { email: invite.email },
    });
  });
}

/** Public lookup for the signup page. Returns null for unknown, used, revoked or expired tokens. */
export async function findUsableInvite(token: string) {
  if (!token || token.length > 200) return null;
  const invite = await prisma.invite.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { workspace: { select: { name: true, slug: true } }, agency: { select: { name: true, slug: true, active: true } } },
  });
  if (invite?.agency && !invite.agency.active) return null;
  if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= new Date()) return null;
  return invite;
}

/** True when some workspace has a live invite for this email (gate for account creation). */
export async function hasPendingInviteFor(email: string): Promise<boolean> {
  const count = await prisma.invite.count({
    where: { email: normalizeEmail(email), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  return count > 0;
}

/**
 * Accepts every live invite addressed to the user's email, creating memberships.
 * Called right after account creation and on each sign-in, so a person invited to several
 * workspaces joins all of them. Returns the slugs joined.
 */
export async function acceptPendingInvites(userId: string, email: string, ip?: string | null): Promise<string[]> {
  const normalized = normalizeEmail(email);
  const invites = await prisma.invite.findMany({
    where: { email: normalized, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    include: { workspace: { select: { slug: true } }, agency: { select: { active: true } } },
  });
  const joined: string[] = [];
  for (const invite of invites) {
    if (invite.agency && !invite.agency.active) continue; // the partner agency was switched off
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0) return;
      const member = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: invite.workspaceId, userId } },
      });
      if (member) return; // already a member (active or deactivated): an invite never silently reactivates
      const created = await tx.workspaceMember.create({
        data: {
          workspaceId: invite.workspaceId,
          userId,
          // A partner agency's people are always Guests of the workspace, tagged with their agency.
          role: invite.agencyId ? "GUEST" : invite.role,
          agencyId: invite.agencyId,
          agencyManager: invite.agencyId ? invite.agencyManager : false,
        },
      });
      await applyInviteProfile(tx, created.id, invite.workspaceId, invite.profile);
      await appendAudit(tx, {
        workspaceId: invite.workspaceId,
        actorId: userId,
        action: "invite.accepted",
        targetType: "invite",
        targetId: invite.id,
        ip,
        meta: { role: invite.role, ...(invite.agencyId ? { agencyId: invite.agencyId } : {}) },
      });
      joined.push(invite.workspace.slug);
    });
  }
  return joined;
}
