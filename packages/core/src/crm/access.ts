import { type CrmMember, type CrmRole, type CrmSettings, prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "../audit";
import type { Actor } from "../context";
import { conflict, DomainError, forbidden, invalid, notFound } from "../errors";
import { realtime } from "../events";
import { isTimeZone } from "../notifications";
import { localDay } from "../zoned";
import { generateAccessCode, hashSecret, normalizeAccessCode, verifySecret } from "./crypto";

export const CRM_ROLES = ["CLOSER", "WRITER", "LEADER", "ADMIN", "SUPER_ADMIN"] as const satisfies readonly CrmRole[];

/** Wrong codes or PINs in a row before the account locks. */
export const CRM_MAX_ATTEMPTS = 5;

/** A signed-in workspace member whose CRM access is active and unlocked on this device. */
export interface CrmActor extends Actor {
  crm: { memberId: string; role: CrmRole; teamId: string | null; sessionId: string };
}

export type CrmGateState = "none" | "activate" | "pin" | "locked" | "suspended" | "open";

/** Thrown when the CRM must be unlocked (PIN) before the request can run. The client shows the unlock screen. */
export const CRM_LOCKED = "CRM_LOCKED";

export const isAdminRole = (r: CrmRole) => r === "ADMIN" || r === "SUPER_ADMIN";

/** Which CRM roles an admin may grant, change, suspend or revoke. Only a Super Admin manages Admins and Super Admins. */
export function canManageCrmRole(actorRole: CrmRole, target: CrmRole): boolean {
  if (actorRole === "SUPER_ADMIN") return true;
  if (actorRole === "ADMIN") return target === "CLOSER" || target === "WRITER";
  return false;
}

// ── settings ──

export async function crmSettings(workspaceId: string): Promise<CrmSettings> {
  return (
    (await prisma.crmSettings.findUnique({ where: { workspaceId } })) ??
    (await prisma.crmSettings.upsert({ where: { workspaceId }, update: {}, create: { workspaceId } }))
  );
}

/** The business day ("YYYY-MM-DD") an instant belongs to: shifts that run past midnight stay on one day. */
export function businessDay(s: Pick<CrmSettings, "timeZone" | "dayStartMinute">, at: Date): string {
  return localDay(s.timeZone, new Date(at.getTime() - s.dayStartMinute * 60_000));
}

// ── gate: who may use the CRM on this device right now ──

async function activeMember(actor: Actor) {
  return prisma.crmMember.findUnique({ where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: actor.userId } } });
}

function memberState(m: CrmMember | null): Exclude<CrmGateState, "pin" | "open"> | "active" {
  if (!m || m.status === "REVOKED") return "none";
  if (m.status === "SUSPENDED") return "suspended";
  if (m.lockedAt) return "locked";
  if (m.status === "PENDING") return "activate";
  return "active";
}

/** Whether (and how) this person can use the CRM on this sign-in. Never throws. */
export async function crmGate(
  actor: Actor,
  sessionId: string,
  now = new Date(),
): Promise<{ state: CrmGateState; role: CrmRole | null }> {
  const m = await activeMember(actor);
  const state = memberState(m);
  if (state !== "active") return { state, role: m && state !== "none" ? m.role : null };
  const settings = await crmSettings(actor.workspaceId);
  const unlock = await prisma.crmUnlock.findUnique({ where: { memberId_sessionId: { memberId: m!.id, sessionId } } });
  const fresh = unlock && !unlock.revokedAt && now.getTime() - unlock.lastSeenAt.getTime() < settings.idleMinutes * 60_000;
  return { state: fresh ? "open" : "pin", role: m!.role };
}

/**
 * Loads the caller as a CRM user. People without CRM access get NOT_FOUND (the CRM does not exist for them); people
 * whose CRM is locked on this device get FORBIDDEN with CRM_LOCKED. Each call counts as activity for the idle timer.
 */
export async function requireCrm(actor: Actor, sessionId: string, now = new Date()): Promise<CrmActor> {
  const m = await activeMember(actor);
  const state = memberState(m);
  if (state === "none") throw notFound();
  if (state !== "active") throw forbidden(CRM_LOCKED);
  const settings = await crmSettings(actor.workspaceId);
  const unlock = await prisma.crmUnlock.findUnique({ where: { memberId_sessionId: { memberId: m!.id, sessionId } } });
  if (!unlock || unlock.revokedAt || now.getTime() - unlock.lastSeenAt.getTime() >= settings.idleMinutes * 60_000) {
    throw forbidden(CRM_LOCKED);
  }
  if (now.getTime() - unlock.lastSeenAt.getTime() > 30_000) {
    await prisma.crmUnlock.update({ where: { id: unlock.id }, data: { lastSeenAt: now } });
  }
  return { ...actor, crm: { memberId: m!.id, role: m!.role, teamId: m!.teamId, sessionId } };
}

/** For pages that only need to know whether to show the CRM at all (menus, routes). */
export async function hasCrmAccess(actor: Actor): Promise<boolean> {
  return memberState(await activeMember(actor)) !== "none";
}

const PIN_RE = /^\d{6}$/;
const WEAK_PINS = new Set(["000000", "111111", "123456", "654321", "121212", "112233", "123123"]);

function checkPin(pin: string) {
  if (!PIN_RE.test(pin)) throw invalid("Your CRM PIN must be exactly 6 digits.");
  if (WEAK_PINS.has(pin) || /^(\d)\1{5}$/.test(pin)) throw invalid("Choose a PIN that is harder to guess.");
}

async function recordFailure(actor: Actor, m: CrmMember, what: "code" | "pin"): Promise<never> {
  const attempts = m.failedAttempts + 1;
  const lock = attempts >= CRM_MAX_ATTEMPTS;
  await prisma.$transaction(async (tx) => {
    await tx.crmMember.update({
      where: { id: m.id },
      data: { failedAttempts: attempts, lockedAt: lock ? new Date() : undefined },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: lock ? "crm.locked" : what === "code" ? "crm.code_failed" : "crm.pin_failed",
      targetType: "crm_member",
      targetId: m.id,
      ip: actor.ip,
      meta: { attempts },
    });
  });
  if (lock)
    throw forbidden(
      what === "pin"
        ? `Too many wrong attempts. Your CRM PIN is locked. Choose “Forgot your PIN?” and confirm with your account sign-in to set a new one.`
        : "Too many wrong attempts. Your CRM access is locked; ask an admin for a new access code.",
    );
  const left = CRM_MAX_ATTEMPTS - attempts;
  throw invalid(
    `${what === "code" ? "That access code is not right" : "That PIN is not right"}. ${left} ${left === 1 ? "try" : "tries"} left.`,
  );
}

async function openUnlock(memberId: string, sessionId: string, now: Date) {
  await prisma.crmUnlock.upsert({
    where: { memberId_sessionId: { memberId, sessionId } },
    update: { unlockedAt: now, lastSeenAt: now, revokedAt: null },
    create: { memberId, sessionId, unlockedAt: now, lastSeenAt: now },
  });
}

const activateInput = z.object({ code: z.string().min(1).max(40), pin: z.string().max(12) });

/** First entry: the person's own access code, plus the personal 6-digit PIN they choose. */
export async function activateCrm(actor: Actor, sessionId: string, input: unknown, now = new Date()) {
  const parsed = activateInput.safeParse(input);
  if (!parsed.success) throw invalid("Enter your access code and a 6-digit PIN.");
  const m = await activeMember(actor);
  const state = memberState(m);
  if (state === "none") throw forbidden("No access key has been assigned to you yet. Ask a CRM admin for one.");
  if (state === "locked") throw forbidden("Your CRM access is locked; ask an admin for a new access code.");
  if (state !== "activate") throw invalid("Your CRM access is already set up.");
  checkPin(parsed.data.pin);
  if (!m!.codeExpiresAt || m!.codeExpiresAt < now) throw invalid("This access code has expired; ask an admin for a new one.");
  if (!(await verifySecret(normalizeAccessCode(parsed.data.code), m!.codeHash))) await recordFailure(actor, m!, "code");
  const pinHash = await hashSecret(parsed.data.pin);
  await prisma.$transaction(async (tx) => {
    await tx.crmMember.update({
      where: { id: m!.id },
      data: { status: "ACTIVE", codeHash: null, codeExpiresAt: null, pinHash, failedAttempts: 0, activatedAt: now },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.activated",
      targetType: "crm_member",
      targetId: m!.id,
      ip: actor.ip,
    });
  });
  await openUnlock(m!.id, sessionId, now);
}

/** Unlocks the CRM on this device with the personal PIN (new device, or after the idle timeout). Every attempt is audited. */
export async function unlockCrm(actor: Actor, sessionId: string, input: unknown, now = new Date()) {
  // Accept anything the field held (a browser may have filled in a saved password) so the attempt is always recorded.
  const pin = z.object({ pin: z.string().max(500) }).safeParse(input);
  if (!pin.success) throw invalid("Enter your 6-digit CRM PIN.");
  const m = await activeMember(actor);
  const state = memberState(m);
  if (state === "none") throw notFound();
  if (state === "locked") throw forbidden(LOCKED_PIN);
  if (state === "suspended") throw forbidden("Your CRM access is suspended. Ask a CRM admin if you think this is a mistake.");
  if (state === "activate") throw invalid("Enter your access code first.");
  if (!PIN_RE.test(pin.data.pin)) {
    // Not a PIN at all: recorded, but it does not count towards the lockout (it cannot be a guess).
    await prisma.$transaction((tx) =>
      appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "crm.pin_failed",
        targetType: "crm_member",
        targetId: m!.id,
        ip: actor.ip,
        meta: { attempts: m!.failedAttempts, reason: "not_6_digits" },
      }),
    );
    throw invalid(
      "Your CRM PIN is exactly 6 digits. If your browser filled in a saved password, clear the field and type your PIN.",
    );
  }
  if (!(await verifySecret(pin.data.pin, m!.pinHash))) await recordFailure(actor, m!, "pin");
  await prisma.$transaction(async (tx) => {
    if (m!.failedAttempts) await tx.crmMember.update({ where: { id: m!.id }, data: { failedAttempts: 0 } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.unlocked",
      targetType: "crm_member",
      targetId: m!.id,
      ip: actor.ip,
    });
  });
  await openUnlock(m!.id, sessionId, now);
}

const LOCKED_PIN =
  "Your CRM PIN is locked after too many wrong attempts. Choose “Forgot your PIN?” and confirm with your account sign-in to set a new one.";

/** How the person proved it is them before a PIN reset: their account password, or a sign-in in the last few minutes. */
export type CrmReauth = "password" | "recent_sign_in";

/** Failed re-authentications allowed per person in REAUTH_WINDOW_MS before resets pause. */
export const CRM_REAUTH_MAX_FAILURES = 5;
const REAUTH_WINDOW_MS = 15 * 60_000;

/** Whether this person may try to reset their PIN now; if not, the minutes until they may. */
export async function crmReauthWait(actor: Actor, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - REAUTH_WINDOW_MS);
  const fails = await prisma.auditLog.findMany({
    where: { workspaceId: actor.workspaceId, actorId: actor.userId, action: "crm.pin_reset_failed", createdAt: { gte: since } },
    select: { createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (fails.length < CRM_REAUTH_MAX_FAILURES) return 0;
  const oldest = fails[fails.length - CRM_REAUTH_MAX_FAILURES]!.createdAt.getTime();
  return Math.max(1, Math.ceil((oldest + REAUTH_WINDOW_MS - now.getTime()) / 60_000));
}

/** Records a failed re-authentication (wrong account password) before a PIN reset. */
export async function recordCrmReauthFailure(actor: Actor) {
  const m = await activeMember(actor);
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.pin_reset_failed",
      targetType: "crm_member",
      targetId: m?.id ?? null,
      ip: actor.ip,
      meta: { reason: "wrong_password" },
    }),
  );
}

/**
 * Sets a new CRM PIN for someone who forgot theirs or locked it, once the caller has re-authenticated them with their
 * normal account sign-in. Works for active and PIN-locked access; suspended or revoked access stays an admin decision.
 * Unlocks on other devices end; this device is unlocked.
 */
export async function resetCrmPin(actor: Actor, sessionId: string, input: unknown, reauth: CrmReauth, now = new Date()) {
  const parsed = z.object({ pin: z.string().max(12) }).safeParse(input);
  if (!parsed.success) throw invalid("Choose a 6-digit PIN.");
  const m = await activeMember(actor);
  const state = memberState(m);
  if (state === "none") throw notFound();
  if (state === "suspended") throw forbidden("Your CRM access is suspended. Ask a CRM admin if you think this is a mistake.");
  if (state === "activate") throw invalid("Enter the access code an admin gave you to set up your PIN.");
  checkPin(parsed.data.pin);
  const pinHash = await hashSecret(parsed.data.pin);
  await prisma.$transaction(async (tx) => {
    await tx.crmMember.update({ where: { id: m!.id }, data: { pinHash, failedAttempts: 0, lockedAt: null } });
    await tx.crmUnlock.updateMany({ where: { memberId: m!.id, revokedAt: null }, data: { revokedAt: now } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.pin_reset",
      targetType: "crm_member",
      targetId: m!.id,
      ip: actor.ip,
      meta: { reauth, wasLocked: state === "locked" },
    });
  });
  await openUnlock(m!.id, sessionId, now);
}

/** Locks the CRM on this device now. */
export async function lockCrm(actor: Actor, sessionId: string) {
  const m = await activeMember(actor);
  if (!m) return;
  await prisma.crmUnlock.updateMany({ where: { memberId: m.id, sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}

// ── team and access (admins) ──

export interface CrmMemberDTO {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: CrmRole;
  status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REVOKED";
  locked: boolean;
  teamId: string | null;
  teamName: string | null;
  leaderId: string | null;
  codeExpiresAt: string | null;
  activatedAt: string | null;
  canManage: boolean;
}

export function assertCrmAdmin(actor: CrmActor) {
  if (!isAdminRole(actor.crm.role)) throw forbidden();
}

export async function listCrmMembers(actor: CrmActor): Promise<CrmMemberDTO[]> {
  // Team Leaders see their own team (to assign work); admins see everyone.
  if (actor.crm.role !== "LEADER") assertCrmAdmin(actor);
  const rows = await prisma.crmMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      ...(actor.crm.role === "LEADER" ? { status: "ACTIVE" as const } : {}),
    },
    include: { user: { select: { name: true, email: true } }, team: { select: { name: true } } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((m) => ({
    id: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    status: m.status,
    locked: !!m.lockedAt,
    teamId: m.teamId,
    teamName: m.team?.name ?? null,
    leaderId: m.leaderId,
    codeExpiresAt: m.codeExpiresAt?.toISOString() ?? null,
    activatedAt: m.activatedAt?.toISOString() ?? null,
    canManage: canManageCrmRole(actor.crm.role, m.role) && m.userId !== actor.userId,
  }));
}

/** Active people in a role (for assignment pickers and leaderboards). No admin rights needed. */
export async function crmPeople(workspaceId: string, roles: CrmRole[]) {
  const rows = await prisma.crmMember.findMany({
    where: { workspaceId, role: { in: roles }, status: "ACTIVE" },
    include: { user: { select: { name: true, image: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((m) => ({ userId: m.userId, name: m.user.name, image: m.user.image, role: m.role, teamId: m.teamId }));
}

async function issueCode(workspaceId: string, now: Date) {
  const s = await crmSettings(workspaceId);
  const code = generateAccessCode();
  return { code, codeHash: await hashSecret(code), codeExpiresAt: new Date(now.getTime() + s.codeTtlHours * 3_600_000) };
}

async function checkTeamAndLeader(workspaceId: string, teamId: string | null | undefined, leaderId: string | null | undefined) {
  if (teamId && !(await prisma.team.findFirst({ where: { id: teamId, workspaceId } }))) throw invalid("Unknown team.");
  if (leaderId) {
    const l = await prisma.crmMember.findFirst({ where: { workspaceId, userId: leaderId, role: "LEADER" } });
    if (!l) throw invalid("The leader must be a CRM Team Leader.");
  }
}

const grantInput = z.object({
  userId: z.string().min(1).max(64),
  role: z.enum(CRM_ROLES),
  teamId: z.string().uuid().nullish(),
  leaderId: z.string().min(1).max(64).nullish(),
});

/** Grants CRM access and returns the one-time access code (shown once; only its hash is stored). */
export async function grantCrmAccess(actor: CrmActor, input: unknown, now = new Date()) {
  assertCrmAdmin(actor);
  const parsed = grantInput.safeParse(input);
  if (!parsed.success) throw invalid("Choose a person and a CRM role.");
  const d = parsed.data;
  if (!canManageCrmRole(actor.crm.role, d.role)) throw forbidden("Only a Super Admin can grant that role.");
  const member = await prisma.workspaceMember.findFirst({
    where: { workspaceId: actor.workspaceId, userId: d.userId, status: "ACTIVE", user: { isActive: true, isBot: false } },
  });
  if (!member) throw invalid("That person is not an active member of this workspace.");
  if (member.agencyId && d.role !== "WRITER") throw invalid("People of a partner agency can only be Writing Agents.");
  if (!member.agencyId && member.role === "GUEST") throw invalid("Guests cannot use the CRM.");
  await checkTeamAndLeader(actor.workspaceId, d.teamId, d.leaderId);
  const existing = await prisma.crmMember.findUnique({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: d.userId } },
  });
  if (existing && existing.status !== "REVOKED") throw conflict("This person already has CRM access.");
  const { code, codeHash, codeExpiresAt } = await issueCode(actor.workspaceId, now);
  const data = {
    role: d.role,
    status: "PENDING" as const,
    teamId: d.teamId ?? null,
    leaderId: d.leaderId ?? null,
    codeHash,
    codeExpiresAt,
    pinHash: null,
    failedAttempts: 0,
    lockedAt: null,
    activatedAt: null,
    createdById: actor.userId,
  };
  const m = await prisma.$transaction(async (tx) => {
    const row = existing
      ? await tx.crmMember.update({ where: { id: existing.id }, data })
      : await tx.crmMember.create({ data: { ...data, workspaceId: actor.workspaceId, userId: d.userId } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.access_granted",
      targetType: "crm_member",
      targetId: row.id,
      ip: actor.ip,
      meta: { userId: d.userId, role: d.role },
    });
    return row;
  });
  // A key screen the person already has open switches to "enter your key" right away.
  realtime().toUsers([d.userId], "crm:access", { state: "changed" });
  return { memberId: m.id, code, expiresAt: codeExpiresAt.toISOString() };
}

/** A CRM member this admin may manage (not themselves; Admins only Closers and Writing Agents). */
export async function manageableCrmMember(actor: CrmActor, id: string) {
  assertCrmAdmin(actor);
  const m = await prisma.crmMember.findFirst({ where: { id, workspaceId: actor.workspaceId } });
  if (!m) throw notFound();
  if (m.userId === actor.userId) throw forbidden("You cannot change your own CRM access.");
  if (!canManageCrmRole(actor.crm.role, m.role)) throw forbidden("Only a Super Admin can manage this person.");
  return m;
}

async function endSessions(memberId: string, userId: string, now: Date) {
  await prisma.crmUnlock.updateMany({ where: { memberId, revokedAt: null }, data: { revokedAt: now } });
  realtime().toUsers([userId], "crm:access", { state: "changed" });
}

const updateInput = z
  .object({ role: z.enum(CRM_ROLES), teamId: z.string().uuid().nullable(), leaderId: z.string().min(1).max(64).nullable() })
  .partial()
  .strict();

export async function updateCrmMember(actor: CrmActor, id: string, input: unknown) {
  const m = await manageableCrmMember(actor, id);
  const parsed = updateInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid change.");
  const d = parsed.data;
  if (d.role && !canManageCrmRole(actor.crm.role, d.role)) throw forbidden("Only a Super Admin can grant that role.");
  if (d.role && d.role !== "WRITER") {
    const ws = await prisma.workspaceMember.findFirst({ where: { workspaceId: actor.workspaceId, userId: m.userId } });
    if (ws?.agencyId) throw invalid("People of a partner agency can only be Writing Agents.");
  }
  await checkTeamAndLeader(actor.workspaceId, d.teamId, d.leaderId);
  await prisma.$transaction(async (tx) => {
    await tx.crmMember.update({ where: { id }, data: d });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.member_changed",
      targetType: "crm_member",
      targetId: id,
      ip: actor.ip,
      meta: { from: { role: m.role, teamId: m.teamId, leaderId: m.leaderId }, to: d },
    });
  });
  if (d.role && d.role !== m.role) realtime().toUsers([m.userId], "crm:access", { state: "changed" });
}

/** New access code: also the way to unlock a locked account or reset a forgotten PIN. Ends current CRM sessions. */
export async function regenerateCrmCode(actor: CrmActor, id: string, now = new Date()) {
  const m = await manageableCrmMember(actor, id);
  if (m.status === "REVOKED") throw invalid("Access was revoked; grant it again instead.");
  const { code, codeHash, codeExpiresAt } = await issueCode(actor.workspaceId, now);
  await prisma.$transaction(async (tx) => {
    await tx.crmMember.update({
      where: { id },
      data: { status: "PENDING", codeHash, codeExpiresAt, pinHash: null, failedAttempts: 0, lockedAt: null, activatedAt: null },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.code_regenerated",
      targetType: "crm_member",
      targetId: id,
      ip: actor.ip,
    });
  });
  await endSessions(m.id, m.userId, now);
  return { code, expiresAt: codeExpiresAt.toISOString() };
}

export async function setCrmMemberStatus(
  actor: CrmActor,
  id: string,
  status: "SUSPENDED" | "ACTIVE" | "REVOKED",
  now = new Date(),
) {
  const m = await manageableCrmMember(actor, id);
  if (status === "ACTIVE" && m.status !== "SUSPENDED") throw invalid("Only suspended access can be restored.");
  if (status === "ACTIVE" && !m.pinHash) {
    // Suspended before activation: back to waiting for the code.
    await prisma.crmMember.update({ where: { id }, data: { status: "PENDING" } });
  } else {
    await prisma.crmMember.update({
      where: { id },
      data: status === "REVOKED" ? { status, codeHash: null, codeExpiresAt: null, pinHash: null } : { status },
    });
  }
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action:
        status === "REVOKED" ? "crm.access_revoked" : status === "SUSPENDED" ? "crm.access_suspended" : "crm.access_restored",
      targetType: "crm_member",
      targetId: id,
      ip: actor.ip,
    }),
  );
  if (status !== "ACTIVE") await endSessions(m.id, m.userId, now);
}

/**
 * The first Super Admin: the workspace Owner can make themselves one while the CRM has none (live or pending).
 * Returns their access code.
 */
export async function bootstrapCrmSuperAdmin(actor: Actor, now = new Date()) {
  if (actor.role !== "OWNER") throw forbidden();
  if (await otherSuperAdmins(actor.workspaceId, actor.userId)) throw conflict("The CRM already has a Super Admin.");
  const { code, codeHash, codeExpiresAt } = await issueCode(actor.workspaceId, now);
  const data = {
    role: "SUPER_ADMIN" as const,
    status: "PENDING" as const,
    codeHash,
    codeExpiresAt,
    pinHash: null,
    failedAttempts: 0,
    lockedAt: null,
    activatedAt: null,
    createdById: actor.userId,
  };
  await prisma.$transaction(async (tx) => {
    const row = await tx.crmMember.upsert({
      where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: actor.userId } },
      update: data,
      create: { ...data, workspaceId: actor.workspaceId, userId: actor.userId },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.access_granted",
      targetType: "crm_member",
      targetId: row.id,
      ip: actor.ip,
      meta: { role: "SUPER_ADMIN", bootstrap: true },
    });
  });
  return { code, expiresAt: codeExpiresAt.toISOString() };
}

/**
 * Super Admins that block a (re-)bootstrap by this Owner: anyone else's live Super Admin access, or the Owner's own once
 * it is set up. An Owner whose own setup code was lost or expired can issue a fresh one, so they are never shut out.
 */
async function otherSuperAdmins(workspaceId: string, ownerId: string): Promise<number> {
  return prisma.crmMember.count({
    where: {
      workspaceId,
      role: "SUPER_ADMIN",
      OR: [
        { userId: { not: ownerId }, status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] } },
        { userId: ownerId, status: { in: ["ACTIVE", "SUSPENDED"] } },
      ],
    },
  });
}

/** Whether the Owner (`ownerId`) can make themselves the CRM's Super Admin now. */
export async function crmNeedsSuperAdmin(workspaceId: string, ownerId?: string): Promise<boolean> {
  if (ownerId) return !(await otherSuperAdmins(workspaceId, ownerId));
  return !(await prisma.crmMember.count({
    where: { workspaceId, role: "SUPER_ADMIN", status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] } },
  }));
}

// ── CRM settings (admins) ──

export interface CrmSettingsDTO {
  timeZone: string;
  dayStartMinute: number;
  idleMinutes: number;
  codeTtlHours: number;
  channelId: string | null;
  celebrate: boolean;
}

export function toSettingsDTO(s: CrmSettings): CrmSettingsDTO {
  return {
    timeZone: s.timeZone,
    dayStartMinute: s.dayStartMinute,
    idleMinutes: s.idleMinutes,
    codeTtlHours: s.codeTtlHours,
    channelId: s.channelId,
    celebrate: s.celebrate,
  };
}

const settingsInput = z
  .object({
    timeZone: z.string().max(64),
    dayStartMinute: z.number().int().min(0).max(1439),
    idleMinutes: z.number().int().min(5).max(240),
    codeTtlHours: z.number().int().min(1).max(168),
    channelId: z.string().uuid().nullable(),
    celebrate: z.boolean(),
  })
  .partial()
  .strict();

export async function updateCrmSettings(actor: CrmActor, input: unknown): Promise<CrmSettingsDTO> {
  assertCrmAdmin(actor);
  const parsed = settingsInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid settings.");
  const d = parsed.data;
  if (d.timeZone !== undefined && !isTimeZone(d.timeZone)) throw invalid("Unknown time zone.");
  if (d.channelId) {
    const c = await prisma.conversation.findFirst({
      where: { id: d.channelId, workspaceId: actor.workspaceId, kind: "CHANNEL", visibility: "PRIVATE", archivedAt: null },
    });
    if (!c) throw invalid("The CRM channel must be an open private channel.");
  }
  await crmSettings(actor.workspaceId);
  const s = await prisma.$transaction(async (tx) => {
    const row = await tx.crmSettings.update({ where: { workspaceId: actor.workspaceId }, data: d });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.settings_changed",
      ip: actor.ip,
      meta: d,
    });
    return row;
  });
  return toSettingsDTO(s);
}

// ── carriers and plans ──

export interface CarrierDTO {
  id: string;
  name: string;
  active: boolean;
  /** The carrier's products. `label` is what the Primary and Backup carrier dropdowns show. */
  plans: {
    id: string;
    name: string;
    label: string;
    planType: string;
    active: boolean;
    sort: number;
    /** How many application questions the product's packet has. */
    questionCount: number;
  }[];
}

/**
 * The legacy CRM's carrier list (step "03 Carriers"), in its order and with its exact labels. Each entry is one
 * product of a carrier; its label is the product name. Added to a workspace once; admins can add, rename or switch
 * off products afterwards in CRM Settings.
 */
export const STANDARD_CARRIERS: readonly { carrier: string; products: readonly [label: string, planType: string][] }[] = [
  {
    carrier: "Citizens/CICA Life",
    products: [
      ["Citizens/CICA Life Standard (Level)", "Level"],
      ["Citizens/CICA Life Guaranteed Issue (Graded)", "Graded"],
    ],
  },
  { carrier: "GTL", products: [["GTL Graded Benefit (Graded)", "Graded"]] },
  {
    carrier: "Transamerica",
    products: [
      ["Transamerica FE Express Solution (Level)", "Level"],
      ["Transamerica Graded Express Solution (Graded)", "Graded"],
    ],
  },
  {
    carrier: "American-Amicable",
    products: [
      ["American-Amicable: Senior Choice Immediate Death Benefit Plan (Level)", "Level"],
      ["American-Amicable: Senior Choice Graded Death Benefit Plan (Graded)", "Graded"],
      ["American-Amicable: Senior Choice Return of Premium Benefit Plan (ROP)", "ROP"],
    ],
  },
  {
    carrier: "Mutual of Omaha",
    products: [
      ["Mutual of Omaha: Living Promise Level Benefit Plan (Level)", "Level"],
      ["Mutual of Omaha: Living Promise Graded Benefit Plan (Graded)", "Graded"],
    ],
  },
];

/** A product's name in the carrier dropdowns: its own name when it already names the carrier, else "Carrier — Product". */
export const productLabel = (carrier: string, plan: string) =>
  plan.toLowerCase().startsWith(carrier.toLowerCase()) ? plan : `${carrier} — ${plan}`;

/** Adds the standard carrier list to a workspace the first time its carriers are needed (never again after that). */
export async function ensureStandardCarriers(workspaceId: string): Promise<void> {
  const settings = await prisma.crmSettings.upsert({ where: { workspaceId }, create: { workspaceId }, update: {} });
  if (settings.carriersSeeded) return;
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.crmSettings.updateMany({
      where: { workspaceId, carriersSeeded: false },
      data: { carriersSeeded: true },
    });
    if (claimed.count !== 1) return; // another request got here first
    const top = await tx.crmPlan.aggregate({ where: { carrier: { workspaceId } }, _max: { sort: true } });
    let sort = (top._max.sort ?? 0) + 1;
    for (const { carrier, products } of STANDARD_CARRIERS) {
      const c = await tx.crmCarrier.upsert({
        where: { workspaceId_name: { workspaceId, name: carrier } },
        create: { workspaceId, name: carrier },
        update: {},
      });
      for (const [name, planType] of products)
        await tx.crmPlan.upsert({
          where: { carrierId_name: { carrierId: c.id, name } },
          create: { carrierId: c.id, name, planType, sort: sort++ },
          update: {},
        });
    }
  });
}

export async function listCarriers(actor: CrmActor, opts: { includeInactive?: boolean } = {}): Promise<CarrierDTO[]> {
  await ensureStandardCarriers(actor.workspaceId);
  const all = opts.includeInactive && isAdminRole(actor.crm.role);
  const rows = await prisma.crmCarrier.findMany({
    where: { workspaceId: actor.workspaceId, ...(all ? {} : { active: true }) },
    include: {
      plans: {
        where: all ? {} : { active: true },
        orderBy: [{ sort: "asc" }, { name: "asc" }],
        include: { _count: { select: { questions: true } } },
      },
    },
    orderBy: { name: "asc" },
  });
  const firstSort = (c: (typeof rows)[number]) => c.plans[0]?.sort ?? Number.MAX_SAFE_INTEGER;
  return rows
    .sort((a, b) => firstSort(a) - firstSort(b) || a.name.localeCompare(b.name))
    .map((c) => ({
      id: c.id,
      name: c.name,
      active: c.active,
      plans: c.plans.map((p) => ({
        id: p.id,
        name: p.name,
        label: productLabel(c.name, p.name),
        planType: p.planType,
        active: p.active,
        sort: p.sort,
        questionCount: p._count.questions,
      })),
    }));
}

const nameField = z.string().trim().min(1, "Enter a name.").max(80);

export async function saveCarrier(actor: CrmActor, input: unknown, id?: string) {
  assertCrmAdmin(actor);
  const parsed = z.object({ name: nameField, active: z.boolean().optional() }).safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid carrier.");
  try {
    if (id) {
      const c = await prisma.crmCarrier.findFirst({ where: { id, workspaceId: actor.workspaceId } });
      if (!c) throw notFound();
      await prisma.crmCarrier.update({ where: { id }, data: parsed.data });
    } else {
      await prisma.crmCarrier.create({ data: { workspaceId: actor.workspaceId, name: parsed.data.name } });
    }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw conflict("A carrier with that name already exists.");
  }
}

export async function savePlan(actor: CrmActor, input: unknown, id?: string) {
  assertCrmAdmin(actor);
  const parsed = z
    .object({
      carrierId: z.string().uuid().optional(),
      name: nameField,
      planType: z.string().max(40).optional(),
      active: z.boolean().optional(),
    })
    .safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid plan.");
  const d = parsed.data;
  try {
    if (id) {
      const p = await prisma.crmPlan.findFirst({ where: { id, carrier: { workspaceId: actor.workspaceId } } });
      if (!p) throw notFound();
      await prisma.crmPlan.update({ where: { id }, data: { name: d.name, planType: d.planType, active: d.active } });
    } else {
      const c =
        d.carrierId && (await prisma.crmCarrier.findFirst({ where: { id: d.carrierId, workspaceId: actor.workspaceId } }));
      if (!c) throw invalid("Choose a carrier.");
      // New products go to the end of the dropdown.
      const top = await prisma.crmPlan.aggregate({
        where: { carrier: { workspaceId: actor.workspaceId } },
        _max: { sort: true },
      });
      await prisma.crmPlan.create({
        data: { carrierId: c.id, name: d.name, planType: d.planType ?? "", sort: (top._max.sort ?? 0) + 1 },
      });
    }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw conflict("That carrier already has a plan with that name.");
  }
}
