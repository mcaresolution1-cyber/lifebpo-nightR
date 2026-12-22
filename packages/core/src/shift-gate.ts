import { prisma, type Role } from "@teamhub/db";
import { z } from "zod";
import { LOCK_AFTER_SHIFT_MINUTES, LOCK_EXTENSIONS, lockOf, managesPerson, type ShiftLockDTO, shiftWindow } from "./attendance";

export { LOCK_AFTER_SHIFT_MINUTES, LOCK_EXTENSIONS, lockOf, type ShiftLockDTO };
import { appendAudit } from "./audit";
import { type Actor, can } from "./context";
import { conflict, DomainError, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { type Mail, type SendContext, simpleHtml } from "./mail";
import { type DeliveryDeps, deliverNotifications } from "./notifications";
import { isProtectedRole } from "./permissions";
import type { NotificationDTO } from "./realtime-types";
import { addDays, dateToDay, dayToDate } from "./zoned";

/**
 * Shift check-in reminders and the post-shift lock. Both read the same roster and attendance as the Attendance
 * pages; neither applies to Owners or Admins.
 *
 * - At shift start, everyone rostered who has not checked in is told "Your shift starts now — check in to access
 *   TeamHub." (in the app, by Web Push when the app is closed, and by email when SMTP is set up).
 * - After the shift's grace time they are told again; the Team board shows them as Late.
 * - An hour after the shift ends, anyone still checked in is locked out of the app until they check out, or HR or
 *   an admin extends or lifts the lock (both audited).
 */

export const SHIFT_LOCKED = "SHIFT_LOCKED";

export interface ShiftGateDTO {
  /** My rostered shift has started and I have not checked in. */
  checkIn: { shiftName: string; start: string; end: string; late: boolean } | null;
  lock: ShiftLockDTO | null;
}

/** Thrown for any action while the post-shift lock is on: the API answers 423 and the app shows the lock screen. */
export class ShiftLockedError extends DomainError {
  constructor(readonly lock: ShiftLockDTO) {
    super("Your shift has ended. Access is locked. Contact HR or your admin if you need more time.", "FORBIDDEN");
    this.name = "ShiftLockedError";
  }
}

/** My post-shift lock, if any. */
export async function shiftLock(actor: Actor, now = new Date()): Promise<ShiftLockDTO | null> {
  if (isProtectedRole(actor.role)) return null;
  const open = await prisma.attendance.findFirst({
    where: { workspaceId: actor.workspaceId, userId: actor.userId, checkOutAt: null },
    orderBy: { checkInAt: "desc" },
  });
  return open ? lockOf(open, actor.role, now) : null;
}

/** Refuses any action while my post-shift lock is on (used by every API route and socket write, except checking out). */
export async function assertNotShiftLocked(actor: Actor, now = new Date()): Promise<void> {
  const lock = await shiftLock(actor, now);
  if (lock?.locked) throw new ShiftLockedError(lock);
}

/** What the app shell needs: the check-in prompt and the lock. */
export async function shiftGate(actor: Actor, now = new Date()): Promise<ShiftGateDTO> {
  if (isProtectedRole(actor.role) || actor.role === "GUEST") return { checkIn: null, lock: null };
  const [lock, due] = await Promise.all([
    shiftLock(actor, now),
    dueCheckIns(now, { workspaceId: actor.workspaceId, userId: actor.userId }),
  ]);
  const d = due[0];
  return {
    lock,
    checkIn: d ? { shiftName: d.shiftName, start: d.start.toISOString(), end: d.end.toISOString(), late: d.late } : null,
  };
}

// ── Check-in reminders ───────────────────────────────────────────────────────────────────────────

interface DueCheckIn {
  workspaceId: string;
  workspaceSlug: string;
  timeZone: string;
  userId: string;
  email: string;
  day: string;
  shiftName: string;
  start: Date;
  end: Date;
  late: boolean;
}

/**
 * Everyone whose rostered shift is running now and who has not checked in for it (not Owners, Admins or guests).
 * late: past the shift's grace time.
 */
export async function dueCheckIns(now = new Date(), only?: { workspaceId: string; userId: string }): Promise<DueCheckIn[]> {
  // Roster days are local dates; two days either side of UTC today covers every time zone and overnight shifts.
  const utcToday = now.toISOString().slice(0, 10);
  const entries = await prisma.rosterEntry.findMany({
    where: {
      date: { gte: dayToDate(addDays(utcToday, -2)), lte: dayToDate(addDays(utcToday, 1)) },
      shift: { archivedAt: null },
      ...(only ?? {}),
    },
    include: { shift: true },
  });
  if (!entries.length) return [];
  const workspaces = new Map(
    (
      await prisma.workspace.findMany({
        where: { id: { in: [...new Set(entries.map((e) => e.workspaceId))] } },
        select: { id: true, slug: true, timeZone: true },
      })
    ).map((w) => [w.id, w]),
  );
  const running = entries.flatMap((e) => {
    const ws = workspaces.get(e.workspaceId);
    if (!ws) return [];
    const day = dateToDay(e.date);
    const w = shiftWindow(ws.timeZone, day, e.shift);
    if (now < w.start || now >= w.end) return [];
    const late = now.getTime() >= w.start.getTime() + e.shift.graceMinutes * 60_000;
    return [{ e, ws, day, w, late }];
  });
  if (!running.length) return [];
  const members = await prisma.workspaceMember.findMany({
    where: {
      OR: running.map((r) => ({ workspaceId: r.e.workspaceId, userId: r.e.userId })),
      status: "ACTIVE",
      user: { isActive: true },
    },
    select: { workspaceId: true, userId: true, role: true, user: { select: { email: true } } },
  });
  const memberOf = new Map(members.map((m) => [`${m.workspaceId}|${m.userId}`, m]));
  const records = await prisma.attendance.findMany({
    where: {
      OR: running.map((r) => ({ workspaceId: r.e.workspaceId, userId: r.e.userId, date: r.e.date })),
    },
    select: { workspaceId: true, userId: true, date: true },
  });
  const checkedIn = new Set(records.map((a) => `${a.workspaceId}|${a.userId}|${dateToDay(a.date)}`));
  return running.flatMap(({ e, ws, day, w, late }) => {
    const m = memberOf.get(`${e.workspaceId}|${e.userId}`);
    if (!m || isProtectedRole(m.role) || m.role === "GUEST") return [];
    if (checkedIn.has(`${e.workspaceId}|${e.userId}|${day}`)) return [];
    return [
      {
        workspaceId: e.workspaceId,
        workspaceSlug: ws.slug,
        timeZone: ws.timeZone,
        userId: e.userId,
        email: m.user.email,
        day,
        shiftName: e.shift.name,
        start: w.start,
        end: w.end,
        late,
      },
    ];
  });
}

const clock = (tz: string, d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeStyle: "short" }).format(d);

export const CHECK_IN_BODY = "Your shift starts now — check in to access TeamHub.";

function noticeFor(d: DueCheckIn): NotificationDTO {
  const url = `/w/${d.workspaceSlug}/attendance`;
  return d.late
    ? {
        messageId: null,
        conversationId: null,
        threadId: null,
        kind: "shift",
        title: "You have not checked in",
        body: `Your ${d.shiftName} shift started at ${clock(d.timeZone, d.start)}. Check in now: you are shown as late on the team board.`,
        url,
      }
    : {
        messageId: null,
        conversationId: null,
        threadId: null,
        kind: "shift",
        title: `${d.shiftName} shift`,
        body: CHECK_IN_BODY,
        url,
      };
}

/**
 * Sends each due check-in reminder once (the worker runs this every minute; several workers may run it safely):
 * at shift start, and again once the grace time has passed. A reminder never goes out once they checked in.
 */
export async function runShiftNotices(
  deps: DeliveryDeps & { sendMail?: (m: Mail, ctx?: SendContext) => Promise<unknown>; appUrl?: string } = {},
  now = new Date(),
): Promise<number> {
  let sent = 0;
  for (const d of await dueCheckIns(now)) {
    const kind = d.late ? "late" : "check_in";
    try {
      await prisma.shiftNotice.create({
        data: { workspaceId: d.workspaceId, userId: d.userId, date: dayToDate(d.day), kind, sentAt: now },
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") continue; // already sent
      throw e;
    }
    const n = noticeFor(d);
    await deliverNotifications([{ userId: d.userId, notification: n }], deps);
    if (deps.sendMail) {
      const link = `${(deps.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}${n.url}`;
      await deps
        .sendMail(
          {
            to: d.email,
            subject: n.title,
            text: `${n.body}\n\nCheck in: ${link}`,
            html: simpleHtml(n.title, n.body, { label: "Check in", url: link }),
          },
          { workspaceId: d.workspaceId, kind: "shift", toUserId: d.userId },
        )
        .catch((e) => console.error("[shift] email failed:", e instanceof Error ? e.message : e));
    }
    sent++;
  }
  // Notices are only needed to avoid repeats within a working day.
  await prisma.shiftNotice.deleteMany({ where: { sentAt: { lt: new Date(now.getTime() - 3 * 86_400_000) } } });
  return sent;
}

// ── Extending or lifting the lock ────────────────────────────────────────────────────────────────

const overrideInput = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("extend"),
    minutes: z
      .number()
      .int()
      .refine((m) => (LOCK_EXTENSIONS as readonly number[]).includes(m)),
  }),
  z.object({ action: z.literal("release") }),
]);

/**
 * HR (and Owners and Admins, by the shift.lock.override permission) give someone more time before the post-shift
 * lock, or lift it for the rest of this shift. Only for people whose attendance they manage; always audited and
 * the person is told.
 */
export async function overrideShiftLock(actor: Actor, userId: string, input: unknown, now = new Date()): Promise<ShiftLockDTO> {
  if (!can(actor, "shift.lock.override")) throw forbidden("You cannot change the post-shift lock.");
  const p = overrideInput.safeParse(input);
  if (!p.success) throw invalid("Choose how much more time to give.");
  if (!(await managesPerson(actor, userId))) throw notFound("Person not found.");
  const member = await prisma.workspaceMember.findFirstOrThrow({
    where: { workspaceId: actor.workspaceId, userId },
    select: { role: true, user: { select: { name: true } } },
  });
  const open = await prisma.attendance.findFirst({
    where: { workspaceId: actor.workspaceId, userId, checkOutAt: null },
    orderBy: { checkInAt: "desc" },
  });
  const current = open ? lockOf(open, member.role, now) : null;
  if (!open || !current) throw conflict(`${member.user.name} is not on a shift that can lock.`);
  const d = p.data;
  const until = d.action === "extend" ? new Date(Math.max(Date.parse(current.lockAt), now.getTime()) + d.minutes * 60_000) : null;
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.attendance.update({
      where: { id: open.id },
      data:
        d.action === "extend"
          ? { lockExtendedUntil: until, lockReleasedAt: null, lockReleasedById: null }
          : { lockReleasedAt: now, lockReleasedById: actor.userId },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: d.action === "extend" ? "shift.lock_extended" : "shift.lock_released",
      targetType: "user",
      targetId: userId,
      meta: {
        attendanceId: open.id,
        shiftEnd: current.shiftEnd,
        wasLocked: current.locked,
        ...(d.action === "extend" ? { minutes: d.minutes, until: until!.toISOString() } : {}),
      },
    });
    return row;
  });
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { timeZone: true } });
  await deliverNotifications([
    {
      userId,
      notification: {
        messageId: null,
        conversationId: null,
        threadId: null,
        kind: "shift",
        title: d.action === "extend" ? "You have more time" : "Your access is unlocked",
        body:
          d.action === "extend"
            ? `You can keep working until ${clock(ws.timeZone, until!)}. Check out when you finish.`
            : "Your access is unlocked for the rest of this shift. Check out when you finish.",
        url: `/w/${actor.workspaceSlug}/attendance`,
      },
    },
  ]).catch(() => {});
  realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "attendance" });
  return lockOf(updated, member.role, now)!;
}
