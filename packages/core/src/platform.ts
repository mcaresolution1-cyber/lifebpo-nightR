import { randomUUID } from "node:crypto";
import { prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import type { Actor } from "./context";
import { normalizeEmail } from "./email-policy";
import { conflict, invalid, notFound } from "./errors";
import { INVITE_TTL_DAYS } from "./invites";
import { generateToken, hashToken } from "./tokens";
import { deleteWorkspace, workspaceInput } from "./workspaces";

/**
 * The Tech Administration: one platform account (User.isTechAdmin) that runs the server. From /tech it creates and
 * deletes workspaces, appoints each workspace's Super Admins, sets the one mail server every workspace sends through,
 * and opens any workspace's Admin console. It is never a workspace member, so it does not appear in people lists,
 * channels or chats, and it cannot open a workspace's chat, CRM or other pages: only the Admin console.
 */

export interface TechAdmin {
  userId: string;
  email: string;
  name: string;
  ip?: string | null;
}

/** The Tech Administration account, or NOT_FOUND (so /tech cannot be probed). */
export async function loadTechAdmin(userId: string, ip?: string | null): Promise<TechAdmin> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true, isTechAdmin: true, isActive: true },
  });
  if (!u?.isTechAdmin || !u.isActive) throw notFound("Not found.");
  return { userId, email: u.email, name: u.name, ip: ip ?? null };
}

export async function isTechAdmin(userId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { isTechAdmin: true, isActive: true } });
  return !!u?.isTechAdmin && u.isActive;
}

/**
 * The Tech Administration working in a workspace's Admin console: Super Admin rights there (and it may appoint Super
 * Admins), without being a member. The workspace's IP allowlist does not apply, so it can never lock this account out.
 */
export async function loadTechActor(userId: string, workspaceSlug: string, ip?: string | null): Promise<Actor> {
  await loadTechAdmin(userId);
  const ws = await prisma.workspace.findUnique({ where: { slug: workspaceSlug }, include: { grants: true } });
  if (!ws) throw notFound("Workspace not found.");
  return {
    userId,
    workspaceId: ws.id,
    workspaceSlug: ws.slug,
    role: "OWNER",
    grants: ws.grants,
    ip: ip ?? null,
    agencyId: null,
    agencyManager: false,
    tech: true,
  };
}

// ───────────────────────── workspaces ─────────────────────────

export interface TechWorkspaceRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  members: number;
  superAdmins: { userId: string; name: string; email: string }[];
  /** Super Admin invites not yet accepted. */
  pendingSuperAdmins: string[];
}

export async function listAllWorkspaces(_tech: TechAdmin): Promise<TechWorkspaceRow[]> {
  const rows = await prisma.workspace.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      slug: true,
      createdAt: true,
      _count: { select: { members: { where: { status: "ACTIVE", user: { isBot: false } } } } },
      members: {
        where: { role: "OWNER", status: "ACTIVE" },
        select: { userId: true, user: { select: { name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      },
      invites: {
        where: { role: "OWNER", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { email: true },
      },
    },
  });
  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    slug: w.slug,
    createdAt: w.createdAt.toISOString(),
    members: w._count.members,
    superAdmins: w.members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email })),
    pendingSuperAdmins: w.invites.map((i) => i.email),
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const emailSchema = z.string().trim().email("Enter a valid email address.").max(254);

export interface SuperAdminInvite {
  email: string;
  token: string;
  expiresAt: Date;
}

async function inviteOwner(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  tech: TechAdmin,
  workspaceId: string,
  email: string,
): Promise<SuperAdminInvite> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  await tx.invite.updateMany({
    where: { workspaceId, email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  const invite = await tx.invite.create({
    data: { workspaceId, email, role: "OWNER", tokenHash: hashToken(token), invitedById: tech.userId, expiresAt },
  });
  await appendAudit(tx, {
    workspaceId,
    actorId: tech.userId,
    action: "invite.created",
    targetType: "invite",
    targetId: invite.id,
    ip: tech.ip,
    meta: { email, role: "OWNER", by: "tech" },
  });
  return { email, token, expiresAt };
}

/**
 * Creates a workspace (it starts with no members). With `superAdminEmail`, also a one-time Super Admin invite: that
 * person opens the link and creates their account. Any number of workspaces may be created.
 */
export async function techCreateWorkspace(
  tech: TechAdmin,
  input: { name: string; slug: string; superAdminEmail?: string | null },
): Promise<{ workspace: { id: string; name: string; slug: string }; invite: SuperAdminInvite | null }> {
  const parsed = workspaceInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid workspace.");
  let email: string | null = null;
  if (input.superAdminEmail?.trim()) {
    const e = emailSchema.safeParse(input.superAdminEmail);
    if (!e.success) throw invalid(e.error.issues[0]?.message ?? "Enter a valid email address.");
    email = normalizeEmail(e.data);
  }
  if (await prisma.workspace.findUnique({ where: { slug: parsed.data.slug } })) throw conflict("That workspace URL is taken.");
  return prisma.$transaction(async (tx) => {
    const ws = await tx.workspace.create({ data: parsed.data, select: { id: true, name: true, slug: true } });
    await appendAudit(tx, {
      workspaceId: ws.id,
      actorId: tech.userId,
      action: "workspace.created",
      targetType: "workspace",
      targetId: ws.id,
      ip: tech.ip,
      meta: { name: ws.name, slug: ws.slug, by: "tech" },
    });
    const invite = email ? await inviteOwner(tx, tech, ws.id, email) : null;
    return { workspace: ws, invite };
  });
}

/** Deletes a workspace and everything in it (see deleteWorkspace); `confirmSlug` must be typed to match. */
export async function techDeleteWorkspace(tech: TechAdmin, slug: string, confirmSlug: string) {
  const actor = await loadTechActor(tech.userId, slug, tech.ip);
  return deleteWorkspace(actor, confirmSlug);
}

export interface TechWorkspaceDetail {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  superAdmins: { userId: string; name: string; email: string }[];
  pendingSuperAdmins: { id: string; email: string; expiresAt: string }[];
  /** Everyone else who could be made a Super Admin (active company people, not partner agency people). */
  others: { userId: string; name: string; email: string; role: Role }[];
}

export async function techWorkspaceDetail(_tech: TechAdmin, slug: string): Promise<TechWorkspaceDetail> {
  const ws = await prisma.workspace.findUnique({ where: { slug } });
  if (!ws) throw notFound("Workspace not found.");
  const [members, invites] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { workspaceId: ws.id, status: "ACTIVE", user: { isActive: true, isBot: false } },
      select: { userId: true, role: true, agencyId: true, user: { select: { name: true, email: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.invite.findMany({
      where: { workspaceId: ws.id, role: "OWNER", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const row = (m: (typeof members)[number]) => ({ userId: m.userId, name: m.user.name, email: m.user.email });
  return {
    id: ws.id,
    name: ws.name,
    slug: ws.slug,
    createdAt: ws.createdAt.toISOString(),
    superAdmins: members.filter((m) => m.role === "OWNER").map(row),
    pendingSuperAdmins: invites.map((i) => ({ id: i.id, email: i.email, expiresAt: i.expiresAt.toISOString() })),
    others: members.filter((m) => m.role !== "OWNER" && !m.agencyId).map((m) => ({ ...row(m), role: m.role })),
  };
}

/** Invites someone to be a Super Admin of a workspace. The link is shown once and can be emailed. */
export async function techInviteSuperAdmin(tech: TechAdmin, slug: string, rawEmail: string): Promise<SuperAdminInvite> {
  const e = emailSchema.safeParse(rawEmail);
  if (!e.success) throw invalid(e.error.issues[0]?.message ?? "Enter a valid email address.");
  const email = normalizeEmail(e.data);
  const ws = await prisma.workspace.findUnique({ where: { slug } });
  if (!ws) throw notFound("Workspace not found.");
  const member = await prisma.workspaceMember.findFirst({ where: { workspaceId: ws.id, user: { email } } });
  if (member?.status === "ACTIVE") {
    throw conflict(
      member.role === "OWNER"
        ? "That person is already a Super Admin."
        : "That person is already a member: make them a Super Admin instead.",
    );
  }
  if (member) throw conflict("That person was deactivated. Reactivate them in the Admin console first.");
  return prisma.$transaction((tx) => inviteOwner(tx, tech, ws.id, email));
}

/** Revokes a pending Super Admin invite. */
export async function techRevokeSuperAdminInvite(tech: TechAdmin, slug: string, inviteId: string) {
  if (!UUID.test(inviteId)) throw notFound("Invite not found.");
  const invite = await prisma.invite.findFirst({
    where: { id: inviteId, role: "OWNER", workspace: { slug }, acceptedAt: null, revokedAt: null },
  });
  if (!invite) throw notFound("Invite not found.");
  await prisma.$transaction(async (tx) => {
    await tx.invite.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
    await appendAudit(tx, {
      workspaceId: invite.workspaceId,
      actorId: tech.userId,
      action: "invite.revoked",
      targetType: "invite",
      targetId: invite.id,
      ip: tech.ip,
      meta: { email: invite.email, role: "OWNER", by: "tech" },
    });
  });
}

/** Makes a member a Super Admin, or (superAdmin false) turns a Super Admin into an Admin. */
export async function techSetSuperAdmin(tech: TechAdmin, slug: string, userId: string, superAdmin: boolean) {
  if (!userId || userId.length > 100) throw notFound("Member not found.");
  const ws = await prisma.workspace.findUnique({ where: { slug } });
  if (!ws) throw notFound("Workspace not found.");
  const member = await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ws.id, userId } } });
  if (!member || member.status !== "ACTIVE") throw notFound("Member not found.");
  if (member.agencyId) throw invalid("People of a partner agency cannot be Super Admins.");
  const role = superAdmin ? "OWNER" : "ADMIN";
  if (superAdmin === (member.role === "OWNER")) return;
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.update({ where: { id: member.id }, data: { role } });
    await appendAudit(tx, {
      workspaceId: ws.id,
      actorId: tech.userId,
      action: "member.role_changed",
      targetType: "user",
      targetId: userId,
      ip: tech.ip,
      meta: { from: member.role, to: role, by: "tech" },
    });
  });
}

// ───────────────────────── the account itself ─────────────────────────

/** How long the set-password link printed by `pnpm bootstrap:tech-admin` works. */
export const TECH_SETUP_HOURS = 24;

/**
 * Creates (or re-issues) the Tech Administration account for `email` and returns a one-time token for the
 * set-password page (/reset-password?token=…). There is only one Tech Administration: another account that holds
 * it is refused unless `replace` is set, which takes the role from it and signs it out.
 */
export async function setUpTechAdmin(input: {
  email: string;
  name?: string;
  replace?: boolean;
}): Promise<{ userId: string; token: string; expiresAt: Date; created: boolean }> {
  const e = emailSchema.safeParse(input.email);
  if (!e.success) throw invalid("Enter a valid email address.");
  const email = normalizeEmail(e.data);
  const name = input.name?.trim() || "Tech Administration";
  const token = generateToken(24);
  const expiresAt = new Date(Date.now() + TECH_SETUP_HOURS * 60 * 60 * 1000);
  return prisma.$transaction(async (tx) => {
    const others = await tx.user.findMany({ where: { isTechAdmin: true, NOT: { email } }, select: { id: true, email: true } });
    if (others.length && !input.replace) {
      throw conflict(`${others[0]!.email} is already the Tech Administration. Run again with --replace to move it to ${email}.`);
    }
    for (const o of others) {
      await tx.user.update({ where: { id: o.id }, data: { isTechAdmin: false } });
      await tx.session.deleteMany({ where: { userId: o.id } });
    }
    const existing = await tx.user.findUnique({ where: { email } });
    if (existing?.isBot) throw invalid("That address belongs to an integration account.");
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { isTechAdmin: true, isActive: true, emailVerified: true } })
      : await tx.user.create({ data: { id: randomUUID(), email, name, emailVerified: true, isTechAdmin: true } });
    // Older set-password links stop working.
    await tx.verification.deleteMany({ where: { value: user.id, identifier: { startsWith: "reset-password:" } } });
    // The same record Better Auth's password reset uses: the page sets the password and the link is spent.
    await tx.verification.create({
      data: { id: randomUUID(), identifier: `reset-password:${token}`, value: user.id, expiresAt },
    });
    await appendAudit(tx, {
      workspaceId: null,
      actorId: null,
      action: "tech_admin.set_up",
      targetType: "user",
      targetId: user.id,
      meta: { email, replaced: others.map((o) => o.email) },
    });
    return { userId: user.id, token, expiresAt, created: !existing };
  });
}
