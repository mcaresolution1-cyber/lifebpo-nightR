import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { type MonitoringPolicy, prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { workedMinutes } from "./attendance";
import { appendAudit } from "./audit";
import { type Actor, can, scopeOf } from "./context";
import { crmConfigured, decryptBytes, encryptBytes, safeEqual, signValue } from "./crm/crypto";
import { sniffImage } from "./crm/files";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { getStorage } from "./files/storage";
import type {
  ActivityReportRowDTO,
  ConsentRowDTO,
  ConsentState,
  MonitoringPolicyDTO,
  MonitoringStateDTO,
  MyActivityDTO,
  NotCapturingReason,
  RawAccessReasonName,
  ViewRecordDTO,
} from "./monitoring-types";
import { notifyUser } from "./notifications";
import { isProtectedRole, PROTECTED_ROLES, ROLE_RANK } from "./permissions";
import { peopleInScope } from "./scope";
import { addDays, DAY_RE, localDay, zonedInstant } from "./zoned";

/**
 * Transparent activity monitoring. Rules enforced here, on every request:
 * - nothing is captured (activity or screenshots) without the person's current consent, or outside clocked-in,
 *   non-break time; uploads that arrive at any other moment are refused and not stored;
 * - people can always see everything captured about themselves;
 * - nobody else sees screenshots except through a reasoned, time-limited grant, and every screenshot they open
 *   is recorded and shown to the person it belongs to;
 * - screenshots are encrypted at rest, served only through one-minute links bound to the viewer, never put in
 *   chat, notifications or search, and deleted after the retention period.
 */

export const SHOT_MAX_BYTES = 2 * 1024 * 1024;
export const SHOT_LINK_SECONDS = 60;
export const RAW_ACCESS_HOURS = 24;
/** The browser reports activity about once a minute; a tick can cover at most this long. */
const MAX_TICK_SECONDS = 150;
const MIN_TICK_GAP_MS = 20_000;

const LEAD_ROLES: Role[] = ["HOD", "MANAGER", "TEAM_LEAD"];

// ── Policy ────────────────────────────────────────────────────────────────────────────────────────

export async function monitoringPolicy(workspaceId: string): Promise<MonitoringPolicy> {
  return prisma.monitoringPolicy.upsert({ where: { workspaceId }, create: { workspaceId }, update: {} });
}

export const toPolicyDTO = (p: MonitoringPolicy): MonitoringPolicyDTO => ({
  enabled: p.enabled,
  captureMinutes: p.captureMinutes,
  idleMinutes: p.idleMinutes,
  retentionDays: p.retentionDays,
  rawAccessLeads: p.rawAccessLeads,
  rawAccessAdmins: p.rawAccessAdmins,
  monitoredRoles: p.monitoredRoles,
  termsVersion: p.termsVersion,
  updatedAt: p.updatedAt.toISOString(),
});

const policyInput = z.object({
  enabled: z.boolean(),
  captureMinutes: z.number().int().min(5, "Capture at most every 5 minutes.").max(60),
  idleMinutes: z.number().int().min(1).max(60),
  retentionDays: z.number().int().min(1).max(365),
  rawAccessLeads: z.boolean(),
  rawAccessAdmins: z.boolean(),
  monitoredRoles: z.array(z.enum(["ADMIN", "HR", "HOD", "MANAGER", "TEAM_LEAD", "AGENT"])).min(1, "Choose who is monitored."),
});

/** Roles whose monitoring this actor may not change: Owner and Admin, and for HR also HR itself. */
export function lockedMonitoringRoles(actor: Actor): Role[] {
  if (isProtectedRole(actor.role)) return [];
  return (["ADMIN", "HR", "HOD", "MANAGER", "TEAM_LEAD", "AGENT"] as Role[]).filter(
    (r) => PROTECTED_ROLES.has(r) || ROLE_RANK[r] <= ROLE_RANK[actor.role],
  );
}

/**
 * Who sets the policy comes from the permission matrix (monitoring.manage: Owner, Admin and HR by default). HR
 * configures it for the roles below Admin; whether Admins (or HR) are monitored, and whether Admins may open
 * screenshots, stay with Super Admins and Admins. Any change people agreed to asks everyone again.
 */
export async function updateMonitoringPolicy(actor: Actor, input: unknown): Promise<MonitoringPolicyDTO> {
  if (!can(actor, "monitoring.manage")) throw forbidden("You cannot change the monitoring policy.");
  const p = policyInput.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Invalid policy.");
  if (p.data.enabled && !crmConfigured())
    throw invalid("Set CRM_ENCRYPTION_KEY on the server first: screenshots are stored encrypted with it.");
  const before = await monitoringPolicy(actor.workspaceId);
  const d = p.data;
  for (const role of lockedMonitoringRoles(actor))
    if (d.monitoredRoles.includes(role as never) !== before.monitoredRoles.includes(role))
      throw forbidden("Only a Super Admin or Admin can change whether Admins or HR are monitored.");
  if (!isProtectedRole(actor.role) && d.rawAccessAdmins !== before.rawAccessAdmins)
    throw forbidden("Only a Super Admin or Admin can change whether Admins may open screenshots.");
  const termsChanged =
    d.captureMinutes !== before.captureMinutes ||
    d.idleMinutes !== before.idleMinutes ||
    d.retentionDays !== before.retentionDays ||
    d.rawAccessLeads !== before.rawAccessLeads ||
    d.rawAccessAdmins !== before.rawAccessAdmins ||
    (d.enabled && !before.enabled);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.monitoringPolicy.update({
      where: { workspaceId: actor.workspaceId },
      data: {
        ...d,
        monitoredRoles: [...new Set(d.monitoredRoles)] as Role[],
        termsVersion: termsChanged ? { increment: 1 } : undefined,
        updatedById: actor.userId,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "monitoring.policy_changed",
      targetType: "workspace",
      targetId: actor.workspaceId,
      meta: { ...d, termsVersion: row.termsVersion },
    });
    return row;
  });
  realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "monitoring" });
  return toPolicyDTO(updated);
}

// ── Consent ───────────────────────────────────────────────────────────────────────────────────────

const isMonitored = (policy: MonitoringPolicy, role: Role) => policy.enabled && policy.monitoredRoles.includes(role);

async function consentOf(
  policy: MonitoringPolicy,
  workspaceId: string,
  userId: string,
  role: Role,
): Promise<{ state: ConsentState; at: Date | null }> {
  if (!isMonitored(policy, role)) return { state: "not_required", at: null };
  const last = await prisma.monitoringConsent.findFirst({
    where: { workspaceId, userId },
    orderBy: { at: "desc" },
  });
  if (!last || last.termsVersion !== policy.termsVersion) return { state: "needed", at: null };
  const state = last.decision === "AGREED" ? "agreed" : last.decision === "DECLINED" ? "declined" : "withdrawn";
  return { state, at: last.at };
}

export async function recordConsent(
  actor: Actor,
  input: unknown,
  ctx: { ip?: string | null; userAgent?: string | null } = {},
  now = new Date(),
): Promise<MonitoringStateDTO> {
  const p = z.object({ decision: z.enum(["AGREED", "DECLINED", "WITHDRAWN"]), termsVersion: z.number().int() }).safeParse(input);
  if (!p.success) throw invalid("Choose whether you agree.");
  const policy = await monitoringPolicy(actor.workspaceId);
  if (!isMonitored(policy, actor.role)) throw invalid("Monitoring does not apply to you.");
  if (p.data.termsVersion !== policy.termsVersion)
    throw conflict("The monitoring terms just changed. Read the new terms before deciding.");
  await prisma.$transaction(async (tx) => {
    await tx.monitoringConsent.create({
      data: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        termsVersion: policy.termsVersion,
        decision: p.data.decision,
        at: now,
        ip: ctx.ip?.slice(0, 64) ?? null,
        userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: `monitoring.consent_${p.data.decision.toLowerCase()}`,
      targetType: "user",
      targetId: actor.userId,
      meta: { termsVersion: policy.termsVersion },
    });
  });
  if (p.data.decision !== "AGREED") await markNotSharing(actor);
  realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "attendance" });
  return monitoringState(actor, now);
}

// ── Capture state ─────────────────────────────────────────────────────────────────────────────────

async function openShift(actor: Actor) {
  return prisma.attendance.findFirst({
    where: { workspaceId: actor.workspaceId, userId: actor.userId, checkOutAt: null },
    include: { breaks: true },
    orderBy: { checkInAt: "desc" },
  });
}

/** Whether capture may run for this person right now, and why not. The browser follows this; uploads re-check it. */
export async function monitoringState(actor: Actor, now = new Date()): Promise<MonitoringStateDTO> {
  const policy = await monitoringPolicy(actor.workspaceId);
  const monitored = isMonitored(policy, actor.role);
  const consent = await consentOf(policy, actor.workspaceId, actor.userId, actor.role);
  const shift = monitored ? await openShift(actor) : null;
  const onBreak = !!shift?.breaks.some((b) => !b.endedAt);
  let notCapturing: NotCapturingReason | null = null;
  if (!policy.enabled) notCapturing = "disabled";
  else if (!monitored) notCapturing = "not_monitored";
  else if (consent.state !== "agreed") notCapturing = "no_consent";
  else if (!shift) notCapturing = "clocked_out";
  else if (onBreak) notCapturing = "on_break";
  else if (!crmConfigured()) notCapturing = "encryption_off";
  const last = monitored
    ? await prisma.activitySample.findFirst({
        where: { workspaceId: actor.workspaceId, userId: actor.userId },
        orderBy: { capturedAt: "desc" },
        select: { capturedAt: true },
      })
    : null;
  void now;
  return {
    policy: toPolicyDTO(policy),
    monitored,
    consent: consent.state,
    consentAt: consent.at?.toISOString() ?? null,
    capturing: notCapturing === null,
    notCapturing,
    attendanceId: notCapturing === null ? shift!.id : null,
    lastScreenshotAt: last?.capturedAt.toISOString() ?? null,
  };
}

async function requireCapturing(actor: Actor, now: Date) {
  const state = await monitoringState(actor, now);
  if (!state.capturing) throw conflict(`MONITORING_OFF:${state.notCapturing}`);
  return state;
}

async function markNotSharing(actor: Actor) {
  await prisma.monitorStatus.updateMany({
    where: { workspaceId: actor.workspaceId, userId: actor.userId },
    data: { sharing: false, idle: false },
  });
}

const tickInput = z.object({
  activeSeconds: z.number().int().min(0).max(MAX_TICK_SECONDS),
  idleSeconds: z.number().int().min(0).max(MAX_TICK_SECONDS),
  idle: z.boolean(),
  sharing: z.boolean(),
  idleSource: z.enum(["system", "page"]),
});

const hourOf = (d: Date) => new Date(Math.floor(d.getTime() / 3600_000) * 3600_000);

/**
 * About once a minute while capture runs, the browser reports active and idle seconds and whether the screen is
 * shared. Refused (and nothing kept) unless capture is allowed right now.
 */
export async function recordActivityTick(actor: Actor, input: unknown, now = new Date()) {
  const p = tickInput.safeParse(input);
  if (!p.success) throw invalid("Invalid activity report.");
  await requireCapturing(actor, now);
  const status = await prisma.monitorStatus.findUnique({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: actor.userId } },
  });
  if (status && now.getTime() - status.lastTickAt.getTime() < MIN_TICK_GAP_MS) return { ok: true };
  // A tick never covers more time than has passed since the previous one.
  const budget = status ? Math.min(MAX_TICK_SECONDS, Math.round((now.getTime() - status.lastTickAt.getTime()) / 1000)) : 60;
  const total = p.data.activeSeconds + p.data.idleSeconds;
  const scale = total > budget ? budget / total : 1;
  const active = Math.round(p.data.activeSeconds * scale);
  const idle = Math.round(p.data.idleSeconds * scale);
  const hour = hourOf(now);
  const key = { workspaceId: actor.workspaceId, userId: actor.userId, hour };
  const add = p.data.sharing ? { activeSeconds: active, idleSeconds: idle } : { unsharedSeconds: active + idle };
  await prisma.activityHour.upsert({
    where: { workspaceId_userId_hour: key },
    create: { ...key, ...add },
    update: Object.fromEntries(Object.entries(add).map(([k, v]) => [k, { increment: v }])),
  });
  await prisma.monitorStatus.upsert({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId: actor.userId } },
    create: { workspaceId: actor.workspaceId, userId: actor.userId, lastTickAt: now, ...pick(p.data) },
    update: { lastTickAt: now, ...pick(p.data) },
  });
  if (!status || status.idle !== p.data.idle || status.sharing !== p.data.sharing) {
    if (status && status.sharing !== p.data.sharing)
      await prisma.$transaction(async (tx) =>
        appendAudit(tx, {
          workspaceId: actor.workspaceId,
          actorId: actor.userId,
          action: p.data.sharing ? "monitoring.share_started" : "monitoring.share_stopped",
          targetType: "user",
          targetId: actor.userId,
        }),
      );
    realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "attendance" });
  }
  return { ok: true };
}

const pick = (d: z.infer<typeof tickInput>) => ({ idle: d.idle, sharing: d.sharing, idleSource: d.idleSource });

async function readAll(body: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of body) {
    size += (c as Buffer).length;
    if (size > limit) throw invalid("The screenshot is too large.");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Stores one screenshot, encrypted. Refused (and nothing stored) unless capture is allowed right now. */
export async function uploadScreenshot(actor: Actor, body: Readable, meta: { surface?: string | null }, now = new Date()) {
  const state = await requireCapturing(actor, now);
  const storage = getStorage();
  if (!storage) throw invalid("File storage is not set up on this server.");
  const last = state.lastScreenshotAt ? Date.parse(state.lastScreenshotAt) : 0;
  if (now.getTime() - last < (state.policy.captureMinutes * 60_000) / 2) throw conflict("A screenshot was just saved.");
  const bytes = await readAll(body, SHOT_MAX_BYTES);
  const type = bytes.length ? sniffImage(bytes) : null;
  if (type !== "image/jpeg" && type !== "image/webp" && type !== "image/png") throw invalid("Send a JPEG, WebP or PNG image.");
  const key = `monitoring/${actor.workspaceId}/${actor.userId}/${randomUUID()}`;
  await storage.put(key, Readable.from(encryptBytes(bytes)), "application/octet-stream");
  const sample = await prisma.activitySample.create({
    data: {
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      attendanceId: state.attendanceId!,
      capturedAt: now,
      surface: (meta.surface ?? "").slice(0, 60),
      fileKey: key,
      sizeBytes: bytes.length,
      deleteAfter: new Date(now.getTime() + state.policy.retentionDays * 86_400_000),
    },
  });
  realtime().toUsers([actor.userId], "ops:changed", { area: "monitoring" });
  return { id: sample.id, capturedAt: sample.capturedAt.toISOString() };
}

// ── My Activity ───────────────────────────────────────────────────────────────────────────────────

async function timeZoneOf(workspaceId: string) {
  return (await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { timeZone: true } })).timeZone;
}

const score = (active: number, idle: number) => (active + idle > 0 ? Math.round((active / (active + idle)) * 100) : null);

async function activityDay(workspaceId: string, userId: string, day: string, tz: string) {
  const from = zonedInstant(tz, day, 0);
  const to = zonedInstant(tz, addDays(day, 1), 0);
  const [samples, hours] = await Promise.all([
    prisma.activitySample.findMany({
      where: { workspaceId, userId, capturedAt: { gte: from, lt: to } },
      orderBy: { capturedAt: "asc" },
    }),
    prisma.activityHour.findMany({ where: { workspaceId, userId, hour: { gte: from, lt: to } }, orderBy: { hour: "asc" } }),
  ]);
  const sum = (k: "activeSeconds" | "idleSeconds" | "unsharedSeconds") => hours.reduce((n, h) => n + h[k], 0);
  return {
    samples,
    hours: hours.map((h) => ({
      hour: h.hour.toISOString(),
      activeMinutes: Math.round(h.activeSeconds / 60),
      idleMinutes: Math.round(h.idleSeconds / 60),
      unsharedMinutes: Math.round(h.unsharedSeconds / 60),
    })),
    active: sum("activeSeconds"),
    idle: sum("idleSeconds"),
    unshared: sum("unsharedSeconds"),
  };
}

/** Everything captured about me on a day, and everyone who opened my screenshots. Always available to me. */
export async function myActivity(actor: Actor, input: unknown, now = new Date()): Promise<MyActivityDTO> {
  const q = z.object({ day: z.string().regex(DAY_RE).optional() }).safeParse(input);
  if (!q.success) throw invalid("Choose a day.");
  const tz = await timeZoneOf(actor.workspaceId);
  const day = q.data.day ?? localDay(tz, now);
  const policy = await monitoringPolicy(actor.workspaceId);
  const d = await activityDay(actor.workspaceId, actor.userId, day, tz);
  return {
    day,
    timeZone: tz,
    shots: d.samples.map((s) => ({
      id: s.id,
      capturedAt: s.capturedAt.toISOString(),
      surface: s.surface,
      deleteAfter: s.deleteAfter.toISOString(),
    })),
    hours: d.hours,
    activeMinutes: Math.round(d.active / 60),
    idleMinutes: Math.round(d.idle / 60),
    unsharedMinutes: Math.round(d.unshared / 60),
    score: score(d.active, d.idle),
    viewedBy: await viewRecords(actor.workspaceId, { subjectId: actor.userId }),
    retentionDays: policy.retentionDays,
  };
}

async function viewRecords(workspaceId: string, where: { subjectId?: string; viewerId?: string }): Promise<ViewRecordDTO[]> {
  const grants = await prisma.rawAccessGrant.findMany({
    where: { workspaceId, ...where },
    include: { _count: { select: { views: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(grants.flatMap((g) => [g.viewerId, g.subjectId]))] } },
    select: { id: true, name: true },
  });
  const name = new Map(people.map((p) => [p.id, p.name]));
  return grants.map((g) => ({
    grantId: g.id,
    viewer: name.get(g.viewerId) ?? "A former member",
    subject: name.get(g.subjectId) ?? "A former member",
    reason: g.reason as RawAccessReasonName,
    details: g.details,
    from: g.fromAt.toISOString(),
    to: g.toAt.toISOString(),
    at: g.createdAt.toISOString(),
    expiresAt: g.expiresAt.toISOString(),
    screenshotsOpened: g._count.views,
  }));
}

// ── Screenshot links ──────────────────────────────────────────────────────────────────────────────

/**
 * A one-minute link to a screenshot, bound to the viewer. My own: always. Someone else's: only through an active
 * grant covering the time it was taken; issuing the link records the view, which the person sees.
 */
export async function screenshotLink(actor: Actor, sampleId: string, grantId: string | null, now = new Date()) {
  const s = await prisma.activitySample.findFirst({ where: { id: sampleId, workspaceId: actor.workspaceId } });
  if (!s) throw notFound("Screenshot not found.");
  if (s.userId !== actor.userId) {
    const grant = grantId
      ? await prisma.rawAccessGrant.findFirst({
          where: {
            id: grantId,
            workspaceId: actor.workspaceId,
            viewerId: actor.userId,
            subjectId: s.userId,
            expiresAt: { gt: now },
            fromAt: { lte: s.capturedAt },
            toAt: { gte: s.capturedAt },
          },
        })
      : null;
    if (!grant || !(await mayOpenRaw(actor, s.userId))) throw notFound("Screenshot not found.");
    await prisma.$transaction(async (tx) => {
      await tx.rawAccessView.create({ data: { grantId: grant.id, sampleId: s.id, at: now } });
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "monitoring.screenshot_viewed",
        targetType: "user",
        targetId: s.userId,
        meta: { grantId: grant.id, sampleId: s.id },
      });
    });
  }
  const exp = Math.floor(now.getTime() / 1000) + SHOT_LINK_SECONDS;
  const sig = signValue(`shot:${actor.userId}:${s.id}:${exp}`);
  return { url: `/api/w/${actor.workspaceSlug}/monitoring/shots/${s.id}?exp=${exp}&sig=${sig}` };
}

/** Serves a screenshot for a signed link, to the person it was issued to. */
export async function readScreenshot(actor: Actor, sampleId: string, exp: string | null, sig: string | null, now = new Date()) {
  const e = Number(exp);
  if (!sig || !Number.isFinite(e) || e < now.getTime() / 1000) throw forbidden("This link has expired.");
  if (!safeEqual(sig, signValue(`shot:${actor.userId}:${sampleId}:${e}`))) throw forbidden("Invalid link.");
  const s = await prisma.activitySample.findFirst({ where: { id: sampleId, workspaceId: actor.workspaceId } });
  const storage = getStorage();
  if (!s || !storage) throw notFound();
  const { body } = await storage.get(s.fileKey);
  const bytes = decryptBytes(await readAll(body, SHOT_MAX_BYTES * 2));
  return { bytes, type: sniffImage(bytes) ?? "application/octet-stream" };
}

// ── Reasoned access to someone's screenshots ──────────────────────────────────────────────────────

/** Whether the policy lets this person open someone's screenshots at all (always with a grant and a reason). */
async function mayOpenRaw(actor: Actor, subjectId: string): Promise<boolean> {
  if (subjectId === actor.userId) return true;
  const policy = await monitoringPolicy(actor.workspaceId);
  const allowed =
    actor.role === "OWNER" ||
    (actor.role === "ADMIN" && policy.rawAccessAdmins) ||
    (LEAD_ROLES.includes(actor.role) && policy.rawAccessLeads);
  if (!allowed) return false;
  if (!isProtectedRole(actor.role)) {
    const subject = await prisma.workspaceMember.findFirst({
      where: { workspaceId: actor.workspaceId, userId: subjectId },
      select: { role: true },
    });
    if (!subject || isProtectedRole(subject.role)) return false;
  }
  const scope = await peopleInScope(actor, "attendance.manage");
  return scope === "all" || scope.has(subjectId);
}

const grantInput = z.object({
  subjectId: z.string().min(1),
  reason: z.enum(["PERFORMANCE_REVIEW", "DISPUTE", "INVESTIGATION", "OTHER"]),
  details: z.string().trim().min(10, "Explain the reason in a sentence (at least 10 characters).").max(500),
  from: z.string().regex(DAY_RE),
  to: z.string().regex(DAY_RE),
});

/** Opens someone's screenshots for a stated reason, for 24 hours. The person is told who, when and why. */
export async function requestRawAccess(actor: Actor, input: unknown, now = new Date()) {
  const p = grantInput.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Give a reason.");
  const d = p.data;
  if (d.subjectId === actor.userId) throw invalid("Your own screenshots are always in My Activity.");
  if (d.to < d.from) throw invalid("The end date is before the start date.");
  if (d.to > addDays(d.from, 31)) throw invalid("Choose at most 31 days.");
  if (!(await mayOpenRaw(actor, d.subjectId))) throw forbidden("You cannot open this person's screenshots.");
  const tz = await timeZoneOf(actor.workspaceId);
  const subject = await prisma.workspaceMember.findFirst({
    where: { workspaceId: actor.workspaceId, userId: d.subjectId },
  });
  if (!subject) throw notFound("Person not found.");
  const grant = await prisma.$transaction(async (tx) => {
    const g = await tx.rawAccessGrant.create({
      data: {
        workspaceId: actor.workspaceId,
        viewerId: actor.userId,
        subjectId: d.subjectId,
        reason: d.reason,
        details: d.details,
        fromAt: zonedInstant(tz, d.from, 0),
        toAt: zonedInstant(tz, addDays(d.to, 1), 0),
        expiresAt: new Date(now.getTime() + RAW_ACCESS_HOURS * 3600_000),
        createdAt: now,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "monitoring.raw_access_granted",
      targetType: "user",
      targetId: d.subjectId,
      meta: { grantId: g.id, reason: d.reason, from: d.from, to: d.to },
    });
    return g;
  });
  // The person is told straight away; the notification carries no activity data.
  const viewer = await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
  await notifyUser(d.subjectId, {
    messageId: null,
    conversationId: null,
    threadId: null,
    kind: "activity",
    title: "Your activity screenshots were opened",
    body: `${viewer?.name ?? "Someone"} can view your screenshots from ${d.from} to ${d.to} for 24 hours. Reason: ${d.details}`.slice(
      0,
      300,
    ),
    url: `/w/${actor.workspaceSlug}/attendance?tab=activity`,
  }).catch(() => {});
  realtime().toUsers([d.subjectId], "ops:changed", { area: "monitoring" });
  return { grantId: grant.id, expiresAt: grant.expiresAt.toISOString() };
}

/** The screenshots a grant covers (times only; each image opens through screenshotLink, which records it). */
export async function grantScreenshots(actor: Actor, grantId: string, now = new Date()) {
  const g = await prisma.rawAccessGrant.findFirst({
    where: { id: grantId, workspaceId: actor.workspaceId, viewerId: actor.userId, expiresAt: { gt: now } },
  });
  if (!g || !(await mayOpenRaw(actor, g.subjectId))) throw notFound("This access has ended.");
  const shots = await prisma.activitySample.findMany({
    where: { workspaceId: actor.workspaceId, userId: g.subjectId, capturedAt: { gte: g.fromAt, lte: g.toAt } },
    orderBy: { capturedAt: "asc" },
    take: 2000,
  });
  return shots.map((s) => ({
    id: s.id,
    capturedAt: s.capturedAt.toISOString(),
    surface: s.surface,
    deleteAfter: s.deleteAfter.toISOString(),
  }));
}

/** My own grants (as a viewer), with how many screenshots I opened. */
export async function myRawAccess(actor: Actor) {
  return viewRecords(actor.workspaceId, { viewerId: actor.userId });
}

// ── Admin reports ─────────────────────────────────────────────────────────────────────────────────

async function membersInScope(actor: Actor, teamId: string | null) {
  const scope = scopeOf(actor, "attendance.manage");
  if (scope === "none" || scope === "self" || scope === "assigned") throw forbidden("You cannot see team activity.");
  const inScope = await peopleInScope(actor, "attendance.manage");
  const members = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      status: "ACTIVE",
      role: { notIn: isProtectedRole(actor.role) ? ["GUEST"] : ["GUEST", ...PROTECTED_ROLES] },
      ...(teamId ? { user: { teamMemberships: { some: { teamId } } } } : {}),
    },
    include: { user: { select: { name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return members.filter((m) => inScope === "all" || inScope.has(m.userId));
}

const reportInput = z.object({
  from: z.string().regex(DAY_RE),
  to: z.string().regex(DAY_RE),
  teamId: z.string().uuid().nullish(),
});

/** Activity percentages and attendance per person: no screenshots. */
export async function activityReport(actor: Actor, input: unknown, now = new Date()): Promise<ActivityReportRowDTO[]> {
  const q = reportInput.safeParse(input);
  if (!q.success) throw invalid("Choose the dates.");
  if (q.data.to < q.data.from) throw invalid("The end date is before the start date.");
  if (q.data.to > addDays(q.data.from, 92)) throw invalid("Choose at most 93 days.");
  const tz = await timeZoneOf(actor.workspaceId);
  const from = zonedInstant(tz, q.data.from, 0);
  const to = zonedInstant(tz, addDays(q.data.to, 1), 0);
  const members = await membersInScope(actor, q.data.teamId ?? null);
  const ids = members.map((m) => m.userId);
  const policy = await monitoringPolicy(actor.workspaceId);
  const [hours, days, consents] = await Promise.all([
    prisma.activityHour.groupBy({
      by: ["userId"],
      where: { workspaceId: actor.workspaceId, userId: { in: ids }, hour: { gte: from, lt: to } },
      _sum: { activeSeconds: true, idleSeconds: true, unsharedSeconds: true },
    }),
    prisma.attendance.findMany({
      where: { workspaceId: actor.workspaceId, userId: { in: ids }, checkInAt: { gte: from, lt: to } },
      include: { breaks: true },
    }),
    latestConsents(actor.workspaceId, ids),
  ]);
  const sums = new Map(hours.map((h) => [h.userId, h._sum]));
  return members.map((m) => {
    const s = sums.get(m.userId);
    const active = s?.activeSeconds ?? 0;
    const idle = s?.idleSeconds ?? 0;
    const mine = days.filter((d) => d.userId === m.userId);
    return {
      userId: m.userId,
      name: m.user.name,
      consent: consentFrom(policy, m.role, consents.get(m.userId)),
      workedMinutes: mine.reduce((n, d) => n + workedMinutes(d, now), 0),
      activeMinutes: Math.round(active / 60),
      idleMinutes: Math.round(idle / 60),
      unsharedMinutes: Math.round((s?.unsharedSeconds ?? 0) / 60),
      score: score(active, idle),
      breaksOverLimit: mine.reduce(
        (n, d) =>
          n +
          d.breaks.filter(
            (b) => b.maxMinutes !== null && (b.endedAt ?? now).getTime() - b.startedAt.getTime() > b.maxMinutes * 60_000,
          ).length,
        0,
      ),
      lateDays: mine.filter((d) => d.lateMinutes > 0).length,
    };
  });
}

async function latestConsents(workspaceId: string, userIds: string[]) {
  const rows = await prisma.monitoringConsent.findMany({
    where: { workspaceId, userId: { in: userIds } },
    orderBy: { at: "desc" },
  });
  const out = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!out.has(r.userId)) out.set(r.userId, r);
  return out;
}

function consentFrom(
  policy: MonitoringPolicy,
  role: Role,
  last: { termsVersion: number; decision: string } | undefined,
): ConsentState {
  if (!isMonitored(policy, role)) return "not_required";
  if (!last || last.termsVersion !== policy.termsVersion) return "needed";
  return last.decision === "AGREED" ? "agreed" : last.decision === "DECLINED" ? "declined" : "withdrawn";
}

/** Consent status of everyone monitoring applies to (for admins and leads in scope). */
export async function consentStatus(actor: Actor): Promise<ConsentRowDTO[]> {
  const members = await membersInScope(actor, null);
  const policy = await monitoringPolicy(actor.workspaceId);
  const consents = await latestConsents(
    actor.workspaceId,
    members.map((m) => m.userId),
  );
  return members
    .filter((m) => policy.monitoredRoles.includes(m.role))
    .map((m) => {
      const last = consents.get(m.userId);
      const consent = consentFrom(policy, m.role, last);
      return {
        userId: m.userId,
        name: m.user.name,
        role: m.role,
        consent,
        at: consent === "needed" ? null : (last?.at.toISOString() ?? null),
      };
    });
}

/** Every reasoned access in scope (who opened whose screenshots, when and why). */
export async function rawAccessLog(actor: Actor) {
  const members = await membersInScope(actor, null);
  const ids = new Set(members.map((m) => m.userId));
  const all = await viewRecords(actor.workspaceId, {});
  const grants = await prisma.rawAccessGrant.findMany({
    where: { workspaceId: actor.workspaceId },
    select: { id: true, subjectId: true },
  });
  const subjectOf = new Map(grants.map((g) => [g.id, g.subjectId]));
  return all.filter((v) => ids.has(subjectOf.get(v.grantId) ?? ""));
}

// ── Retention ─────────────────────────────────────────────────────────────────────────────────────

/** Deletes screenshots past their retention date (files first, then rows). Run nightly by the worker. */
export async function deleteExpiredScreenshots(now = new Date(), batch = 500): Promise<number> {
  const storage = getStorage();
  let deleted = 0;
  for (;;) {
    const rows = await prisma.activitySample.findMany({
      where: { deleteAfter: { lte: now } },
      select: { id: true, fileKey: true },
      take: batch,
    });
    if (!rows.length) return deleted;
    for (const r of rows) await storage?.delete(r.fileKey).catch(() => {});
    const res = await prisma.activitySample.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    deleted += res.count;
    if (rows.length < batch) return deleted;
  }
}
