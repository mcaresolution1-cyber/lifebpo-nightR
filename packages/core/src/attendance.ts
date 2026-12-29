import { type Attendance, type AttendanceBreak, prisma, type Role, type Shift } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, scopeOf } from "./context";
import { csvFile } from "./csv";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { isProtectedRole, PROTECTED_ROLES } from "./permissions";
import { realtime } from "./events";
import { peopleInScope } from "./scope";
import { addDays, DAY_RE, dateToDay, dayToDate, localDay, weekday, zonedInstant } from "./zoned";

/**
 * Shifts, roster and attendance. Shifts are defined in the workspace's local time; a shift whose end is before
 * its start runs past midnight and belongs to the day it starts. Check-ins are flagged late after the grace time.
 */

export interface ShiftDTO {
  id: string;
  name: string;
  startMinute: number;
  endMinute: number;
  graceMinutes: number;
  breakMinutes: number;
}

export interface AttendanceDTO {
  id: string;
  date: string;
  shiftName: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  checkInAt: string;
  checkOutAt: string | null;
  lateMinutes: number;
  breakMinutes: number;
  /** Break time that counts as working time (paid break types). */
  paidBreakMinutes: number;
  onBreakSince: string | null;
  /** The break running now, with its type and limit. */
  currentBreak: { typeName: string | null; paid: boolean; maxMinutes: number | null; since: string } | null;
  /** Breaks that went over their type's limit. */
  overLimitBreaks: number;
  note: string;
}

export interface BreakTypeDTO {
  id: string;
  name: string;
  paid: boolean;
  maxMinutes: number;
}

export interface MyShiftDTO {
  timeZone: string;
  today: string;
  /** The rostered shift for the working day now (with its UTC start and end), if any. */
  shift: (ShiftDTO & { date: string; start: string; end: string }) | null;
  attendance: AttendanceDTO | null;
  breakAllowance: number;
  breakTypes: BreakTypeDTO[];
}

export interface BoardRowDTO {
  userId: string;
  name: string;
  shift: { id: string; name: string; start: string; end: string } | null;
  attendance: AttendanceDTO | null;
  flags: (
    | "late"
    | "absent"
    | "not_checked_in"
    | "over_break"
    | "left_early"
    | "on_break"
    | "not_rostered"
    | "idle"
    | "not_sharing"
    | "locked"
  )[];
  /** The post-shift lock for someone still checked in after a rostered shift (never for Owners or Admins). */
  lock: ShiftLockDTO | null;
}

/** The app locks this long after a shift ends for people still checked in. */
export const LOCK_AFTER_SHIFT_MINUTES = 60;
export const LOCK_EXTENSIONS = [30, 60, 120, 240] as const;
export interface ShiftLockDTO {
  locked: boolean;
  /** When the shift ended and when the app locks (or locked). */
  shiftEnd: string;
  lockAt: string;
  shiftName: string | null;
  extendedUntil: string | null;
  released: boolean;
}

type LockRow = {
  shiftName: string | null;
  shiftEnd: Date | null;
  checkOutAt: Date | null;
  lockExtendedUntil: Date | null;
  lockReleasedAt: Date | null;
};

/** The lock for one attendance record (null when it cannot lock: checked out, or not on a rostered shift). */
export function lockOf(a: LockRow, role: Role, now = new Date()): ShiftLockDTO | null {
  if (isProtectedRole(role) || a.checkOutAt || !a.shiftEnd) return null;
  const base = a.shiftEnd.getTime() + LOCK_AFTER_SHIFT_MINUTES * 60_000;
  const lockAt = Math.max(base, a.lockExtendedUntil?.getTime() ?? 0);
  return {
    locked: !a.lockReleasedAt && now.getTime() >= lockAt,
    shiftEnd: a.shiftEnd.toISOString(),
    lockAt: new Date(lockAt).toISOString(),
    shiftName: a.shiftName,
    extendedUntil: a.lockExtendedUntil?.toISOString() ?? null,
    released: !!a.lockReleasedAt,
  };
}

export interface RosterDTO {
  days: string[];
  people: { userId: string; name: string }[];
  entries: Record<string, Record<string, string>>;
  canEdit: boolean;
}

const MAX_SHIFT_MINUTES = 16 * 60;
const MAX_ROSTER_DAYS = 62;
/** Check-in opens this long before a shift starts. */
const EARLY_CHECK_IN_MINUTES = 120;

export const toShiftDTO = (s: Shift): ShiftDTO => ({
  id: s.id,
  name: s.name,
  startMinute: s.startMinute,
  endMinute: s.endMinute,
  graceMinutes: s.graceMinutes,
  breakMinutes: s.breakMinutes,
});

type AttendanceRow = Attendance & { breaks: AttendanceBreak[] };

function breakMinutes(a: AttendanceRow, now: Date, only?: (b: AttendanceBreak) => boolean): number {
  let ms = 0;
  for (const b of a.breaks) if (!only || only(b)) ms += (b.endedAt ?? now).getTime() - b.startedAt.getTime();
  return Math.round(ms / 60_000);
}

const overLimit = (b: AttendanceBreak, now: Date) =>
  b.maxMinutes !== null && (b.endedAt ?? now).getTime() - b.startedAt.getTime() > b.maxMinutes * 60_000;

/** Minutes worked: checked-in time minus unpaid breaks (paid breaks count as work). */
export function workedMinutes(a: AttendanceRow, now = new Date()): number {
  const end = a.checkOutAt ?? now;
  const total = Math.round((end.getTime() - a.checkInAt.getTime()) / 60_000);
  return Math.max(0, total - breakMinutes(a, now, (b) => !b.paid));
}

function toAttendanceDTO(a: AttendanceRow, now = new Date()): AttendanceDTO {
  return {
    id: a.id,
    date: dateToDay(a.date),
    shiftName: a.shiftName,
    shiftStart: a.shiftStart?.toISOString() ?? null,
    shiftEnd: a.shiftEnd?.toISOString() ?? null,
    checkInAt: a.checkInAt.toISOString(),
    checkOutAt: a.checkOutAt?.toISOString() ?? null,
    lateMinutes: a.lateMinutes,
    breakMinutes: breakMinutes(a, now),
    paidBreakMinutes: breakMinutes(a, now, (b) => b.paid),
    onBreakSince: a.breaks.find((b) => !b.endedAt)?.startedAt.toISOString() ?? null,
    currentBreak: (() => {
      const b = a.checkOutAt ? undefined : a.breaks.find((x) => !x.endedAt);
      return b ? { typeName: b.typeName, paid: b.paid, maxMinutes: b.maxMinutes, since: b.startedAt.toISOString() } : null;
    })(),
    overLimitBreaks: a.breaks.filter((b) => overLimit(b, now)).length,
    note: a.note,
  };
}

export function shiftWindow(tz: string, day: string, s: Pick<Shift, "startMinute" | "endMinute">) {
  const end = s.endMinute > s.startMinute ? s.endMinute : s.endMinute + 24 * 60;
  return { start: zonedInstant(tz, day, s.startMinute), end: zonedInstant(tz, day, end) };
}

async function timeZoneOf(workspaceId: string): Promise<string> {
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { timeZone: true } });
  return ws.timeZone;
}

function changed(workspaceId: string) {
  realtime().toWorkspaces([workspaceId], "ops:changed", { area: "attendance" });
}

// ── Shifts ─────────────────────────────────────────────────────────────────────────────────────────

export async function listShifts(actor: Actor): Promise<ShiftDTO[]> {
  const rows = await prisma.shift.findMany({
    where: { workspaceId: actor.workspaceId, archivedAt: null },
    orderBy: [{ startMinute: "asc" }, { name: "asc" }],
  });
  return rows.map(toShiftDTO);
}

const minute = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 - 1);
const shiftInput = z.object({
  name: z.string().trim().min(1, "Name the shift.").max(60, "Shift names can be at most 60 characters."),
  startMinute: minute,
  endMinute: minute,
  graceMinutes: z.number().int().min(0).max(120).default(10),
  breakMinutes: z.number().int().min(0).max(240).default(60),
});

/** Shift definitions are workspace-wide, so only people who manage attendance for everyone can edit them. */
function assertManagesAll(actor: Actor) {
  if (scopeOf(actor, "attendance.manage") !== "all") throw forbidden("Only workspace-wide attendance managers can edit shifts.");
}

export const PROTECTED_SHIFT_MESSAGE = "Only a Super Admin or Admin can change a Super Admin's or Admin's shifts.";

/**
 * Owner and Admin shifts stay theirs: anyone else (HR, a Head of Department...) may not edit or archive a shift
 * that a Super Admin or Admin is rostered on from today onwards.
 */
async function assertShiftNotProtected(actor: Actor, shiftId: string) {
  if (isProtectedRole(actor.role)) return;
  const today = localDay(await timeZoneOf(actor.workspaceId));
  const owners = await prisma.workspaceMember.findMany({
    where: { workspaceId: actor.workspaceId, role: { in: [...PROTECTED_ROLES] } },
    select: { userId: true },
  });
  const used = await prisma.rosterEntry.count({
    where: { shiftId, date: { gte: dayToDate(today) }, userId: { in: owners.map((o) => o.userId) } },
  });
  if (used) throw forbidden(PROTECTED_SHIFT_MESSAGE);
}

export async function saveShift(actor: Actor, id: string | null, input: unknown): Promise<ShiftDTO> {
  assertManagesAll(actor);
  if (id) await assertShiftNotProtected(actor, id);
  const parsed = shiftInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid shift.");
  const d = parsed.data;
  if (d.startMinute === d.endMinute) throw invalid("A shift must end at a different time than it starts.");
  const length = (d.endMinute - d.startMinute + 24 * 60) % (24 * 60);
  if (length > MAX_SHIFT_MINUTES) throw invalid("Shifts can be at most 16 hours long.");
  try {
    const shift = await prisma.$transaction(async (tx) => {
      const s = id
        ? await tx.shift.update({ where: { id, workspaceId: actor.workspaceId, archivedAt: null }, data: d })
        : await tx.shift.create({ data: { ...d, workspaceId: actor.workspaceId } });
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: id ? "shift.updated" : "shift.created",
        targetType: "shift",
        targetId: s.id,
        meta: d,
      });
      return s;
    });
    changed(actor.workspaceId);
    return toShiftDTO(shift);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") throw conflict("A shift with that name already exists.");
    if (code === "P2025") throw notFound("Shift not found.");
    throw e;
  }
}

/** Archives a shift: it leaves the list and future roster days, but past attendance keeps its times. */
export async function archiveShift(actor: Actor, id: string) {
  assertManagesAll(actor);
  const shift = await prisma.shift.findFirst({ where: { id, workspaceId: actor.workspaceId, archivedAt: null } });
  if (!shift) throw notFound("Shift not found.");
  await assertShiftNotProtected(actor, id);
  const today = localDay(await timeZoneOf(actor.workspaceId));
  await prisma.$transaction(async (tx) => {
    await tx.shift.update({
      where: { id },
      data: { archivedAt: new Date(), name: `${shift.name} (archived ${shift.id.slice(-6)})` },
    });
    await tx.rosterEntry.deleteMany({ where: { shiftId: id, date: { gte: dayToDate(today) } } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "shift.archived",
      targetType: "shift",
      targetId: id,
      meta: { name: shift.name },
    });
  });
  changed(actor.workspaceId);
}

// ── Roster ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * The people whose shifts and attendance the actor manages: their attendance.manage scope, without guests, and
 * without Owners and Admins unless the actor is one.
 */
async function peopleFor(actor: Actor, teamId: string | null) {
  const scope = await peopleInScope(actor, "attendance.manage");
  let ids: string[] | null = scope === "all" ? null : [...scope];
  if (teamId) {
    const team = await prisma.team.findFirst({
      where: { id: teamId, workspaceId: actor.workspaceId },
      select: { members: true },
    });
    if (!team) throw notFound("Team not found.");
    const inTeam = team.members.map((m) => m.userId);
    ids = ids ? ids.filter((id) => inTeam.includes(id)) : inTeam;
  }
  const members = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      status: "ACTIVE",
      role: { notIn: isProtectedRole(actor.role) ? ["GUEST"] : ["GUEST", ...PROTECTED_ROLES] },
      ...(ids ? { userId: { in: ids } } : {}),
    },
    select: { userId: true, role: true, user: { select: { name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return members.map((m) => ({ userId: m.userId, name: m.user.name, role: m.role }));
}

const rosterQuery = z.object({
  from: z.string().regex(DAY_RE),
  days: z.number().int().min(1).max(31).default(7),
  teamId: z.string().uuid().nullish(),
});

export async function getRoster(actor: Actor, input: unknown): Promise<RosterDTO> {
  assertCan(actor, "attendance.manage");
  const q = rosterQuery.safeParse(input);
  if (!q.success) throw invalid("Choose a start date.");
  const days = Array.from({ length: q.data.days }, (_, i) => addDays(q.data.from, i));
  const people = await peopleFor(actor, q.data.teamId ?? null);
  const rows = await prisma.rosterEntry.findMany({
    where: {
      workspaceId: actor.workspaceId,
      userId: { in: people.map((p) => p.userId) },
      date: { gte: dayToDate(days[0]!), lte: dayToDate(days.at(-1)!) },
    },
    select: { userId: true, date: true, shiftId: true },
  });
  const entries: RosterDTO["entries"] = {};
  for (const r of rows) (entries[r.userId] ??= {})[dateToDay(r.date)] = r.shiftId;
  return {
    days,
    people: people.map(({ userId, name }) => ({ userId, name })),
    entries,
    canEdit: !["self", "assigned"].includes(scopeOf(actor, "attendance.manage")),
  };
}

const rosterInput = z.object({
  userIds: z.array(z.string().min(1).max(64)).min(1, "Choose people.").max(500),
  shiftId: z.string().uuid().nullable(),
  from: z.string().regex(DAY_RE, "Choose a start date."),
  to: z.string().regex(DAY_RE, "Choose an end date."),
  /** Days of the week to fill (0 = Sunday); all when omitted. */
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
});

/** Puts people on a shift (or off the roster, with shiftId null) for a range of days. */
export async function setRoster(actor: Actor, input: unknown): Promise<{ changed: number }> {
  const scope = scopeOf(actor, "attendance.manage");
  if (scope === "none" || scope === "self" || scope === "assigned") throw forbidden("You cannot edit the roster.");
  const parsed = rosterInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid roster change.");
  const { userIds, shiftId, from, to, weekdays } = parsed.data;
  if (to < from) throw invalid("The end date is before the start date.");
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (days.length >= MAX_ROSTER_DAYS) throw invalid(`Plan at most ${MAX_ROSTER_DAYS} days at a time.`);
    if (!weekdays || weekdays.includes(weekday(d))) days.push(d);
  }
  const allowed = new Set((await peopleFor(actor, null)).map((p) => p.userId));
  const outside = userIds.filter((id) => !allowed.has(id));
  if (outside.length) {
    const protectedCount = isProtectedRole(actor.role)
      ? 0
      : await prisma.workspaceMember.count({
          where: { workspaceId: actor.workspaceId, userId: { in: outside }, role: { in: [...PROTECTED_ROLES] } },
        });
    throw forbidden(protectedCount ? PROTECTED_SHIFT_MESSAGE : "Some of these people are outside the teams you manage.");
  }
  if (shiftId && !(await prisma.shift.findFirst({ where: { id: shiftId, workspaceId: actor.workspaceId, archivedAt: null } })))
    throw notFound("Shift not found.");

  const count = await prisma.$transaction(async (tx) => {
    const dates = days.map(dayToDate);
    const removed = await tx.rosterEntry.deleteMany({
      where: { workspaceId: actor.workspaceId, userId: { in: userIds }, date: { in: dates } },
    });
    let n = removed.count;
    if (shiftId) {
      const created = await tx.rosterEntry.createMany({
        data: userIds.flatMap((userId) =>
          dates.map((date) => ({ workspaceId: actor.workspaceId, userId, date, shiftId, createdById: actor.userId })),
        ),
      });
      n = created.count;
    }
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "roster.updated",
      targetType: "shift",
      targetId: shiftId,
      meta: { people: userIds.length, from, to, weekdays: weekdays ?? null, cleared: !shiftId },
    });
    return n;
  });
  changed(actor.workspaceId);
  return { changed: count };
}

// ── Checking in and out ────────────────────────────────────────────────────────────────────────────

/** The working day a moment belongs to: an overnight shift from yesterday that is still running wins. */
async function workingDay(workspaceId: string, userId: string, tz: string, now: Date) {
  const today = localDay(tz, now);
  const yesterday = addDays(today, -1);
  const entries = await prisma.rosterEntry.findMany({
    where: { workspaceId, userId, date: { in: [dayToDate(yesterday), dayToDate(today)] } },
    include: { shift: true },
  });
  const byDay = new Map(entries.map((e) => [dateToDay(e.date), e.shift]));
  const prev = byDay.get(yesterday);
  if (prev && shiftWindow(tz, yesterday, prev).end > now) return { day: yesterday, shift: prev };
  return { day: today, shift: byDay.get(today) ?? null };
}

const withBreaks = { breaks: { orderBy: { startedAt: "asc" as const } } };

async function openAttendance(actor: Actor) {
  return prisma.attendance.findFirst({
    where: { workspaceId: actor.workspaceId, userId: actor.userId, checkOutAt: null },
    include: withBreaks,
    orderBy: { checkInAt: "desc" },
  });
}

export async function myShift(actor: Actor, now = new Date()): Promise<MyShiftDTO> {
  const tz = await timeZoneOf(actor.workspaceId);
  const open = await openAttendance(actor);
  const { day, shift } = await workingDay(actor.workspaceId, actor.userId, tz, now);
  const attendance =
    open ??
    (await prisma.attendance.findUnique({
      where: { workspaceId_userId_date: { workspaceId: actor.workspaceId, userId: actor.userId, date: dayToDate(day) } },
      include: withBreaks,
    }));
  const w = shift ? shiftWindow(tz, day, shift) : null;
  return {
    timeZone: tz,
    today: localDay(tz, now),
    shift: shift && w ? { ...toShiftDTO(shift), date: day, start: w.start.toISOString(), end: w.end.toISOString() } : null,
    attendance: attendance ? toAttendanceDTO(attendance, now) : null,
    breakAllowance: shift?.breakMinutes ?? 60,
    breakTypes: await activeBreakTypes(actor.workspaceId),
  };
}

export async function checkIn(actor: Actor, now = new Date()): Promise<MyShiftDTO> {
  if (actor.role === "GUEST") throw forbidden("Guests do not check in.");
  if (await openAttendance(actor)) throw conflict("You are already checked in.");
  const tz = await timeZoneOf(actor.workspaceId);
  const { day, shift } = await workingDay(actor.workspaceId, actor.userId, tz, now);
  const w = shift ? shiftWindow(tz, day, shift) : null;
  if (w && now.getTime() < w.start.getTime() - EARLY_CHECK_IN_MINUTES * 60_000)
    throw invalid("Check-in opens two hours before your shift starts.");
  const minutesLate = w ? Math.floor((now.getTime() - w.start.getTime()) / 60_000) : 0;
  const lateMinutes = shift && minutesLate > shift.graceMinutes ? minutesLate : 0;
  try {
    await prisma.attendance.create({
      data: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        date: dayToDate(day),
        shiftId: shift?.id ?? null,
        shiftName: shift?.name ?? null,
        shiftStart: w?.start ?? null,
        shiftEnd: w?.end ?? null,
        checkInAt: now,
        lateMinutes,
      },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw conflict("You already checked in and out for this shift.");
    throw e;
  }
  changed(actor.workspaceId);
  return myShift(actor, now);
}

export async function checkOut(actor: Actor, now = new Date()): Promise<MyShiftDTO> {
  const open = await openAttendance(actor);
  if (!open) throw conflict("You are not checked in.");
  await prisma.$transaction([
    prisma.attendanceBreak.updateMany({ where: { attendanceId: open.id, endedAt: null }, data: { endedAt: now } }),
    prisma.attendance.update({ where: { id: open.id }, data: { checkOutAt: now } }),
  ]);
  changed(actor.workspaceId);
  return myShift(actor, now);
}

/** Starts a break of a type (lunch, short break...) or ends the current one. Monitoring pauses during breaks. */
export async function setBreak(actor: Actor, on: boolean, now = new Date(), breakTypeId?: string | null): Promise<MyShiftDTO> {
  const open = await openAttendance(actor);
  if (!open) throw conflict("Check in first.");
  const current = open.breaks.find((b) => !b.endedAt);
  if (on) {
    if (current) throw conflict("You are already on a break.");
    const types = await activeBreakTypes(actor.workspaceId);
    const type = breakTypeId ? types.find((t) => t.id === breakTypeId) : types[0];
    if (breakTypeId && !type) throw invalid("Choose a break type.");
    await prisma.attendanceBreak.create({
      data: {
        attendanceId: open.id,
        startedAt: now,
        breakTypeId: type?.id ?? null,
        typeName: type?.name ?? null,
        paid: type?.paid ?? false,
        maxMinutes: type?.maxMinutes ?? null,
      },
    });
  } else {
    if (!current) throw conflict("You are not on a break.");
    await prisma.attendanceBreak.update({ where: { id: current.id }, data: { endedAt: now } });
  }
  changed(actor.workspaceId);
  return myShift(actor, now);
}

/** A note on an attendance day (for example the reason for being late): by the person, or a manager in scope. */
export async function setAttendanceNote(actor: Actor, id: string, note: unknown) {
  const text = z.string().trim().max(300, "Notes can be at most 300 characters.").safeParse(note);
  if (!text.success) throw invalid(text.error.issues[0]!.message);
  const a = await prisma.attendance.findFirst({ where: { id, workspaceId: actor.workspaceId } });
  if (!a) throw notFound("Attendance record not found.");
  if (a.userId !== actor.userId && !(await managesPerson(actor, a.userId))) throw notFound("Attendance record not found.");
  await prisma.attendance.update({ where: { id }, data: { note: text.data } });
  changed(actor.workspaceId);
}

/** Whether the actor manages this person's attendance (their scope, never a Super Admin or Admin unless they are one). */
export async function managesPerson(actor: Actor, userId: string): Promise<boolean> {
  const scope = scopeOf(actor, "attendance.manage");
  if (scope === "none" || scope === "self" || scope === "assigned") return false;
  const m = await prisma.workspaceMember.findFirst({
    where: { workspaceId: actor.workspaceId, userId, status: "ACTIVE" },
    select: { role: true },
  });
  if (!m || m.role === "GUEST" || (isProtectedRole(m.role) && !isProtectedRole(actor.role))) return false;
  const people = await peopleInScope(actor, "attendance.manage");
  return people === "all" || people.has(userId);
}

// ── Break types ───────────────────────────────────────────────────────────────────────────────────

const DEFAULT_BREAK_TYPES = [
  { name: "Lunch", paid: false, maxMinutes: 60, sort: 0 },
  { name: "Short break", paid: true, maxMinutes: 15, sort: 1 },
  { name: "Bio break", paid: true, maxMinutes: 10, sort: 2 },
];

/** The workspace's break types; the defaults are created the first time. */
export async function activeBreakTypes(workspaceId: string): Promise<BreakTypeDTO[]> {
  if ((await prisma.breakType.count({ where: { workspaceId } })) === 0)
    await prisma.breakType.createMany({
      data: DEFAULT_BREAK_TYPES.map((t) => ({ ...t, workspaceId })),
      skipDuplicates: true,
    });
  const rows = await prisma.breakType.findMany({
    where: { workspaceId, archivedAt: null },
    orderBy: [{ sort: "asc" }, { name: "asc" }],
  });
  return rows.map((t) => ({ id: t.id, name: t.name, paid: t.paid, maxMinutes: t.maxMinutes }));
}

const breakTypeInput = z.object({
  name: z.string().trim().min(1, "Give the break type a name.").max(40),
  paid: z.boolean(),
  maxMinutes: z.number().int().min(1, "The limit must be at least 1 minute.").max(240),
});

export async function saveBreakType(actor: Actor, id: string | null, input: unknown): Promise<BreakTypeDTO[]> {
  assertManagesAll(actor);
  const p = breakTypeInput.safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Invalid break type.");
  await activeBreakTypes(actor.workspaceId); // creates the defaults first, so a new type is added to them
  try {
    if (id) {
      const r = await prisma.breakType.updateMany({ where: { id, workspaceId: actor.workspaceId }, data: p.data });
      if (r.count !== 1) throw notFound("Break type not found.");
    } else {
      const count = await prisma.breakType.count({ where: { workspaceId: actor.workspaceId } });
      await prisma.breakType.create({ data: { ...p.data, workspaceId: actor.workspaceId, sort: count } });
    }
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw conflict("A break type with that name already exists.");
    throw e;
  }
  await prisma.$transaction(async (tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "attendance.break_type_saved",
      targetType: "workspace",
      targetId: actor.workspaceId,
      meta: { ...p.data },
    }),
  );
  changed(actor.workspaceId);
  return activeBreakTypes(actor.workspaceId);
}

export async function archiveBreakType(actor: Actor, id: string): Promise<BreakTypeDTO[]> {
  assertManagesAll(actor);
  const r = await prisma.breakType.updateMany({
    where: { id, workspaceId: actor.workspaceId, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  if (r.count !== 1) throw notFound("Break type not found.");
  changed(actor.workspaceId);
  return activeBreakTypes(actor.workspaceId);
}

// ── Boards and reports ─────────────────────────────────────────────────────────────────────────────

const boardQuery = z.object({ day: z.string().regex(DAY_RE).optional(), teamId: z.string().uuid().nullish() });

/** Who is rostered or checked in on a day, with late, absent, long-break and early-leave flags. */
export async function attendanceBoard(
  actor: Actor,
  input: unknown,
  now = new Date(),
): Promise<{ day: string; rows: BoardRowDTO[] }> {
  assertCan(actor, "attendance.manage");
  const q = boardQuery.safeParse(input);
  if (!q.success) throw invalid("Choose a day.");
  const tz = await timeZoneOf(actor.workspaceId);
  const day = q.data.day ?? localDay(tz, now);
  const people = await peopleFor(actor, q.data.teamId ?? null);
  const ids = people.map((p) => p.userId);
  const [roster, records] = await Promise.all([
    prisma.rosterEntry.findMany({
      where: { workspaceId: actor.workspaceId, userId: { in: ids }, date: dayToDate(day) },
      include: { shift: true },
    }),
    prisma.attendance.findMany({
      where: { workspaceId: actor.workspaceId, userId: { in: ids }, date: dayToDate(day) },
      include: withBreaks,
    }),
  ]);
  const statuses = await prisma.monitorStatus.findMany({
    where: { workspaceId: actor.workspaceId, userId: { in: ids } },
  });
  const statusOf = new Map(statuses.map((st) => [st.userId, st]));
  const shiftOf = new Map(roster.map((r) => [r.userId, r.shift]));
  const recordOf = new Map(records.map((r) => [r.userId, r]));
  // Today, people still checked in from an earlier day (an overnight shift, a forgotten check-out) show too.
  if (day === localDay(tz, now)) {
    const open = await prisma.attendance.findMany({
      where: { workspaceId: actor.workspaceId, userId: { in: ids }, checkOutAt: null, date: { lt: dayToDate(day) } },
      include: withBreaks,
    });
    for (const r of open) if (!recordOf.has(r.userId)) recordOf.set(r.userId, r);
  }
  const rows: BoardRowDTO[] = [];
  for (const p of people) {
    const shift = shiftOf.get(p.userId);
    const rec = recordOf.get(p.userId);
    if (!shift && !rec) continue;
    const w = shift ? shiftWindow(tz, day, shift) : null;
    const flags: BoardRowDTO["flags"] = [];
    const lock = rec ? lockOf(rec, p.role, now) : null;
    if (!shift) flags.push("not_rostered");
    if (lock?.locked) flags.push("locked");
    if (rec) {
      if (rec.lateMinutes > 0) flags.push("late");
      if (rec.breaks.some((b) => !b.endedAt) && !rec.checkOutAt) flags.push("on_break");
      const allowance = shift?.breakMinutes ?? 60;
      if (breakMinutes(rec, now) > allowance || rec.breaks.some((b) => overLimit(b, now))) flags.push("over_break");
      const live = statusOf.get(p.userId);
      if (
        !rec.checkOutAt &&
        !rec.breaks.some((b) => !b.endedAt) &&
        live &&
        now.getTime() - live.lastTickAt.getTime() < 3 * 60_000
      ) {
        if (live.idle) flags.push("idle");
        if (!live.sharing) flags.push("not_sharing");
      }
      const end = rec.shiftEnd ?? w?.end;
      if (rec.checkOutAt && end && rec.checkOutAt.getTime() < end.getTime() - 5 * 60_000) flags.push("left_early");
    } else if (shift && w && now >= w.start) {
      // Shift started without a check-in: "not checked in" until it ends, late after the grace time, then absent.
      if (now >= w.end) flags.push("absent");
      else {
        flags.push("not_checked_in");
        if (now.getTime() >= w.start.getTime() + shift.graceMinutes * 60_000) flags.push("late");
      }
    }
    rows.push({
      userId: p.userId,
      name: p.name,
      shift: shift && w ? { id: shift.id, name: shift.name, start: w.start.toISOString(), end: w.end.toISOString() } : null,
      attendance: rec ? toAttendanceDTO(rec, now) : null,
      flags,
      lock,
    });
  }
  return { day, rows };
}

/** My own recent days. */
export async function myAttendance(actor: Actor, limit = 30): Promise<AttendanceDTO[]> {
  const rows = await prisma.attendance.findMany({
    where: { workspaceId: actor.workspaceId, userId: actor.userId },
    include: withBreaks,
    orderBy: { date: "desc" },
    take: Math.min(Math.max(limit, 1), 90),
  });
  return rows.map((r) => toAttendanceDTO(r));
}

const csvQuery = z.object({ from: z.string().regex(DAY_RE), to: z.string().regex(DAY_RE), teamId: z.string().uuid().nullish() });

export async function attendanceCsv(actor: Actor, input: unknown): Promise<string> {
  const scope = scopeOf(actor, "attendance.manage");
  if (scope === "none" || scope === "self" || scope === "assigned") throw forbidden("You cannot export attendance.");
  const q = csvQuery.safeParse(input);
  if (!q.success) throw invalid("Choose the dates to export.");
  if (q.data.to < q.data.from) throw invalid("The end date is before the start date.");
  if (q.data.to > addDays(q.data.from, 92)) throw invalid("Export at most 93 days at a time.");
  const tz = await timeZoneOf(actor.workspaceId);
  const people = await peopleFor(actor, q.data.teamId ?? null);
  const names = new Map(people.map((p) => [p.userId, p.name]));
  const rows = await prisma.attendance.findMany({
    where: {
      workspaceId: actor.workspaceId,
      userId: { in: [...names.keys()] },
      date: { gte: dayToDate(q.data.from), lte: dayToDate(q.data.to) },
    },
    include: withBreaks,
    orderBy: [{ date: "asc" }, { checkInAt: "asc" }],
  });
  const time = (d: Date | null) =>
    d ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, dateStyle: "short", timeStyle: "short" }).format(d) : "";
  await prisma.$transaction(async (tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "attendance.exported",
      targetType: "workspace",
      targetId: actor.workspaceId,
      meta: { from: q.data.from, to: q.data.to, rows: rows.length },
    }),
  );
  // Active and idle minutes come from the hourly activity totals (only for people who agreed to monitoring).
  const hours = rows.length
    ? await prisma.activityHour.findMany({
        where: {
          workspaceId: actor.workspaceId,
          userId: { in: [...names.keys()] },
          hour: { gte: new Date(rows[0]!.checkInAt.getTime() - 3600_000) },
        },
      })
    : [];
  const activity = (r: AttendanceRow) => {
    const end = r.checkOutAt ?? new Date();
    let active = 0;
    let idle = 0;
    for (const h of hours)
      if (h.userId === r.userId && h.hour.getTime() + 3600_000 > r.checkInAt.getTime() && h.hour < end) {
        active += h.activeSeconds;
        idle += h.idleSeconds;
      }
    return { active: Math.round(active / 60), idle: Math.round(idle / 60) };
  };
  const mins = (ms: number) => String(Math.max(0, Math.round(ms / 60_000)));
  return csvFile(
    [
      "Date",
      "Name",
      "Shift",
      "Shift start",
      "Shift end",
      "Checked in",
      "Checked out",
      "Minutes late",
      "Left early (minutes)",
      "Overtime (minutes)",
      "Paid break minutes",
      "Unpaid break minutes",
      "Breaks over limit",
      "Worked minutes",
      "Active minutes",
      "Idle minutes",
      "Note",
    ],
    rows.map((r) => {
      const now = r.checkOutAt ?? new Date();
      const act = activity(r);
      return [
        dateToDay(r.date),
        names.get(r.userId) ?? "",
        r.shiftName ?? "",
        time(r.shiftStart),
        time(r.shiftEnd),
        time(r.checkInAt),
        time(r.checkOutAt),
        String(r.lateMinutes),
        r.checkOutAt && r.shiftEnd ? mins(r.shiftEnd.getTime() - r.checkOutAt.getTime()) : "",
        r.checkOutAt && r.shiftEnd ? mins(r.checkOutAt.getTime() - r.shiftEnd.getTime()) : "",
        String(breakMinutes(r, now, (b) => b.paid)),
        String(breakMinutes(r, now, (b) => !b.paid)),
        String(r.breaks.filter((b) => overLimit(b, now)).length),
        String(workedMinutes(r, now)),
        String(act.active),
        String(act.idle),
        r.note,
      ];
    }),
  );
}

export async function workspaceTimeZone(actor: Actor): Promise<string> {
  return timeZoneOf(actor.workspaceId);
}
