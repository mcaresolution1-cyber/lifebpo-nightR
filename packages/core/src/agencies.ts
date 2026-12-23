import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { getAllowedDomains, isCompanyEmail, normalizeEmail } from "./email-policy";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { INVITE_TTL_DAYS } from "./invites";
import { setMemberActive } from "./members";
import { generateToken, hashToken } from "./tokens";

/**
 * Partner agencies: an outside agency (for example a writing agency) whose people work this workspace's CRM leads
 * from a portal branded with the agency's name and colour. They are Guests of the workspace tagged with the agency:
 * they see only the CRM (their own leads; an agency manager sees all of the agency's) and sign in with the agency's
 * email domain. The leads never leave this workspace.
 */

export interface AgencyBrand {
  id: string;
  name: string;
  slug: string;
  color: string;
  tagline: string;
}

export interface AgencyDTO extends AgencyBrand {
  emailDomains: string[];
  active: boolean;
  members: number;
  invited: number;
  /** Leads with the agency now (open, not yet closed or dropped). */
  openLeads: number;
}

export interface AgencyMemberDTO {
  userId: string;
  name: string;
  email: string;
  manager: boolean;
  active: boolean;
  /** The person's CRM access: none until a CRM admin grants it (with a one-time key). */
  crm: "none" | "PENDING" | "ACTIVE" | "SUSPENDED" | "REVOKED";
  crmRole: string | null;
}

export interface AgencyInviteDTO {
  id: string;
  email: string;
  manager: boolean;
  expiresAt: string;
}

const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function domainOf(email: string): string | null {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf("@");
  if (at <= 0 || e.indexOf("@") !== at) return null;
  return e.slice(at + 1) || null;
}

/** The active agency whose email domain this address is on, if any. */
export async function agencyForEmail(email: string) {
  const domain = domainOf(email);
  if (!domain) return null;
  return prisma.agency.findFirst({ where: { active: true, emailDomains: { has: domain } } });
}

/**
 * The sign-in rule: company domains (ALLOWED_EMAIL_DOMAINS) plus the domains of active partner agencies. Agency
 * addresses can join only through an agency invite, so they always land in the agency's portal.
 */
export async function isAllowedEmail(email: string): Promise<boolean> {
  if (isCompanyEmail(email)) return true;
  return !!(await agencyForEmail(email));
}

const toBrand = (a: { id: string; name: string; slug: string; color: string; tagline: string }): AgencyBrand => ({
  id: a.id,
  name: a.name,
  slug: a.slug,
  color: a.color,
  tagline: a.tagline,
});

/** Branding for an agency's sign-in page (/a/{slug}); null when unknown or switched off. Public: no client data. */
export async function agencyBySlug(slug: string): Promise<AgencyBrand | null> {
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return null;
  const a = await prisma.agency.findFirst({ where: { slug, active: true } });
  return a ? toBrand(a) : null;
}

/** The agency branding of the signed-in person's portal, or null for the company's own people. */
export async function agencyBrandOf(actor: Actor): Promise<AgencyBrand | null> {
  if (!actor.agencyId) return null;
  const a = await prisma.agency.findUnique({ where: { id: actor.agencyId } });
  return a ? toBrand(a) : null;
}

export async function listAgencies(actor: Actor): Promise<AgencyDTO[]> {
  assertCan(actor, "workspace.manage");
  const rows = await prisma.agency.findMany({ where: { workspaceId: actor.workspaceId }, orderBy: { name: "asc" } });
  const ids = rows.map((r) => r.id);
  const [members, invites, leads] = await Promise.all([
    prisma.workspaceMember.groupBy({ by: ["agencyId"], where: { agencyId: { in: ids }, status: "ACTIVE" }, _count: true }),
    prisma.invite.groupBy({
      by: ["agencyId"],
      where: { agencyId: { in: ids }, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      _count: true,
    }),
    prisma.lead.groupBy({
      by: ["agencyId"],
      where: { agencyId: { in: ids }, status: { notIn: ["DEAL_CLOSED", "NOT_INTERESTED"] } },
      _count: true,
    }),
  ]);
  const count = (list: { agencyId: string | null; _count: number }[], id: string) =>
    list.find((x) => x.agencyId === id)?._count ?? 0;
  return rows.map((a) => ({
    ...toBrand(a),
    emailDomains: a.emailDomains,
    active: a.active,
    members: count(members, a.id),
    invited: count(invites, a.id),
    openLeads: count(leads, a.id),
  }));
}

/** Agencies of this workspace for CRM pickers (assign to an agency's queue). */
export async function activeAgencies(workspaceId: string): Promise<AgencyBrand[]> {
  const rows = await prisma.agency.findMany({ where: { workspaceId, active: true }, orderBy: { name: "asc" } });
  return rows.map(toBrand);
}

const agencyInput = z.object({
  name: z.string().trim().min(2, "Enter the agency's name.").max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, "The sign-in link may use letters, numbers and dashes only."),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Choose a colour.")
    .transform((c) => c.toLowerCase()),
  tagline: z.string().trim().max(120).default(""),
  emailDomains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .transform((d) => d.replace(/^@/, ""))
        .refine((d) => DOMAIN.test(d), "Enter email domains like truepromise.com."),
    )
    .min(1, "Add the agency's email domain.")
    .max(10),
  active: z.boolean().default(true),
});

export async function saveAgency(actor: Actor, id: string | null, input: unknown): Promise<AgencyDTO> {
  assertCan(actor, "workspace.manage");
  const p = agencyInput.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Check the agency details.");
  const d = { ...p.data, emailDomains: [...new Set(p.data.emailDomains)] };
  const company = new Set(getAllowedDomains());
  const own = d.emailDomains.find((x) => company.has(x));
  if (own) throw invalid(`${own} is your company's own domain. Use the agency's email domain.`);
  const clash = await prisma.agency.findFirst({
    where: { emailDomains: { hasSome: d.emailDomains }, ...(id ? { id: { not: id } } : {}) },
  });
  if (clash) throw conflict(`Another agency already uses ${d.emailDomains.find((x) => clash.emailDomains.includes(x))}.`);
  if (await prisma.agency.findFirst({ where: { slug: d.slug, ...(id ? { id: { not: id } } : {}) } }))
    throw conflict("That sign-in link is taken. Choose another.");
  if (
    await prisma.agency.findFirst({
      where: {
        workspaceId: actor.workspaceId,
        name: { equals: d.name, mode: "insensitive" },
        ...(id ? { id: { not: id } } : {}),
      },
    })
  )
    throw conflict("An agency with that name exists.");

  const before = id ? await prisma.agency.findFirst({ where: { id, workspaceId: actor.workspaceId } }) : null;
  if (id && !before) throw notFound("Agency not found.");
  const saved = await prisma.$transaction(async (tx) => {
    const row = before
      ? await tx.agency.update({ where: { id: before.id }, data: d })
      : await tx.agency.create({ data: { ...d, workspaceId: actor.workspaceId } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: before ? "agency.updated" : "agency.created",
      targetType: "agency",
      targetId: row.id,
      ip: actor.ip,
      meta: { name: row.name, emailDomains: row.emailDomains, active: row.active },
    });
    // Switching an agency off (or dropping a domain) signs its people out everywhere; sign-in is refused after.
    if (before && ((before.active && !row.active) || before.emailDomains.some((x) => !row.emailDomains.includes(x)))) {
      const people = await tx.workspaceMember.findMany({ where: { agencyId: row.id }, select: { userId: true } });
      await tx.session.deleteMany({ where: { userId: { in: people.map((m) => m.userId) } } });
    }
    return row;
  });
  return (await listAgencies(actor)).find((a) => a.id === saved.id)!;
}

async function loadAgency(actor: Actor, agencyId: string) {
  assertCan(actor, "workspace.manage");
  const a = await prisma.agency.findFirst({ where: { id: agencyId, workspaceId: actor.workspaceId } });
  if (!a) throw notFound("Agency not found.");
  return a;
}

export async function agencyPeople(
  actor: Actor,
  agencyId: string,
): Promise<{ members: AgencyMemberDTO[]; invites: AgencyInviteDTO[] }> {
  await loadAgency(actor, agencyId);
  const [members, invites] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { agencyId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    prisma.invite.findMany({
      where: { agencyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const crm = await prisma.crmMember.findMany({
    where: { workspaceId: actor.workspaceId, userId: { in: members.map((m) => m.userId) } },
  });
  return {
    members: members.map((m) => {
      const c = crm.find((x) => x.userId === m.userId);
      return {
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
        manager: m.agencyManager,
        active: m.status === "ACTIVE",
        crm: c?.status ?? "none",
        crmRole: c?.role ?? null,
      };
    }),
    invites: invites.map((i) => ({ id: i.id, email: i.email, manager: i.agencyManager, expiresAt: i.expiresAt.toISOString() })),
  };
}

const inviteInput = z.object({ email: z.string().trim().email("Enter an email address."), manager: z.boolean().default(false) });

/** Invites someone into the agency's portal. Their address must be on one of the agency's domains. */
export async function inviteAgencyMember(actor: Actor, agencyId: string, input: unknown) {
  const agency = await loadAgency(actor, agencyId);
  if (!agency.active) throw invalid("Switch the agency on first.");
  const p = inviteInput.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Enter an email address.");
  const email = normalizeEmail(p.data.email);
  const domain = domainOf(email);
  if (!domain || !agency.emailDomains.includes(domain))
    throw invalid(`Only ${agency.emailDomains.map((x) => `@${x}`).join(" or ")} addresses can join ${agency.name}.`);
  const existing = await prisma.workspaceMember.findFirst({ where: { workspaceId: actor.workspaceId, user: { email } } });
  if (existing)
    throw conflict(
      existing.status === "ACTIVE" ? "That person is already a member." : "That person was deactivated. Reactivate them instead.",
    );

  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
  const invite = await prisma.$transaction(async (tx) => {
    await tx.invite.updateMany({
      where: { workspaceId: actor.workspaceId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const created = await tx.invite.create({
      data: {
        workspaceId: actor.workspaceId,
        email,
        role: "GUEST",
        agencyId: agency.id,
        agencyManager: p.data.manager,
        tokenHash: hashToken(token),
        invitedById: actor.userId,
        expiresAt,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "agency.member_invited",
      targetType: "agency",
      targetId: agency.id,
      ip: actor.ip,
      meta: { email, manager: p.data.manager },
    });
    return created;
  });
  return { id: invite.id, email, token, expiresAt: expiresAt.toISOString(), agency: toBrand(agency) };
}

export async function revokeAgencyInvite(actor: Actor, agencyId: string, inviteId: string) {
  await loadAgency(actor, agencyId);
  const { count } = await prisma.invite.updateMany({
    where: { id: inviteId, agencyId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!count) throw notFound("Invite not found.");
}

const memberInput = z.object({ manager: z.boolean().optional(), active: z.boolean().optional() });

/** Makes someone the agency's manager (or not), or turns their access off and on. */
export async function updateAgencyMember(actor: Actor, agencyId: string, userId: string, input: unknown) {
  await loadAgency(actor, agencyId);
  const p = memberInput.safeParse(input);
  if (!p.success) throw invalid("Nothing to change.");
  const m = await prisma.workspaceMember.findFirst({ where: { workspaceId: actor.workspaceId, userId, agencyId } });
  if (!m) throw notFound("That person is not in this agency.");
  if (p.data.manager !== undefined && p.data.manager !== m.agencyManager) {
    await prisma.$transaction(async (tx) => {
      await tx.workspaceMember.update({ where: { id: m.id }, data: { agencyManager: p.data.manager } });
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "agency.manager_changed",
        targetType: "user",
        targetId: userId,
        ip: actor.ip,
        meta: { agencyId, manager: p.data.manager },
      });
    });
  }
  if (p.data.active !== undefined && p.data.active !== (m.status === "ACTIVE")) {
    if (userId === actor.userId) throw forbidden();
    await setMemberActive(actor, userId, p.data.active);
    if (!p.data.active) await prisma.session.deleteMany({ where: { userId } });
  }
}

/** Writing agents of one agency (for an agency manager's assignment picker). */
export async function agencyWriters(workspaceId: string, agencyId: string) {
  const rows = await prisma.crmMember.findMany({
    where: {
      workspaceId,
      role: "WRITER",
      status: "ACTIVE",
      user: { memberships: { some: { workspaceId, agencyId, status: "ACTIVE" } } },
    },
    include: { user: { select: { name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((r) => ({ userId: r.userId, name: r.user.name }));
}
