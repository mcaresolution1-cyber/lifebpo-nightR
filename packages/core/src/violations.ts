import { prisma } from "@teamhub/db";
import { shiftWindow } from "./attendance";
import { mailReady, type QueuedMail, queueEmails, simpleHtml } from "./mail";
import { isProtectedRole } from "./permissions";
import { addDays, dateToDay, dayToDate } from "./zoned";

/**
 * Attendance violation emails. The worker runs this every minute; each violation is emailed once, to the person,
 * everyone with the HR role, and the leads of the person's teams. Owners, Admins and guests are not checked
 * (the same people the shift reminders and the post-shift lock leave out).
 *
 * - late: checked in after the shift's grace time (the Team board's "Late").
 * - no_show: rostered, and the shift ended without a check-in.
 * - break_over: one break ran past its type's limit.
 * - breaks_total: all breaks together went past the shift's break allowance.
 *
 * Only violations from the last 12 hours are emailed, so turning email on does not send a backlog.
 */

export type ViolationKind = "late" | "no_show" | "break_over" | "breaks_total";

const WINDOW_MS = 12 * 60 * 60_000;

interface Found {
  workspaceId: string;
  userId: string;
  kind: ViolationKind;
  ref: string;
  day: string;
  minutes: number;
  /** One sentence about what happened, in the third person ("{name}" is replaced) and to the person ("you"). */
  you: string;
  them: string;
  subject: string;
}

const clock = (tz: string, d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeStyle: "short" }).format(d);
const dateLabel = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(dayToDate(day));
const mins = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;

/** What is due for one workspace. */
async function findViolations(
  ws: { id: string; timeZone: string; late: boolean; noShow: boolean; breaks: boolean },
  now: Date,
): Promise<Found[]> {
  const utcToday = now.toISOString().slice(0, 10);
  const days = { gte: dayToDate(addDays(utcToday, -2)), lte: dayToDate(addDays(utcToday, 1)) };
  const since = new Date(now.getTime() - WINDOW_MS);
  const out: Found[] = [];

  if (ws.late || ws.breaks) {
    const records = await prisma.attendance.findMany({
      where: { workspaceId: ws.id, date: days },
      include: { breaks: true },
    });
    const shiftIds = [...new Set(records.map((r) => r.shiftId).filter((x): x is string => !!x))];
    const allowance = new Map(
      (await prisma.shift.findMany({ where: { id: { in: shiftIds } }, select: { id: true, breakMinutes: true } })).map((s) => [
        s.id,
        s.breakMinutes,
      ]),
    );
    for (const a of records) {
      const day = dateToDay(a.date);
      const shift = a.shiftName ?? "shift";
      if (ws.late && a.lateMinutes > 0 && a.checkInAt >= since) {
        const start = a.shiftStart ? ` (it started at ${clock(ws.timeZone, a.shiftStart)})` : "";
        out.push({
          workspaceId: ws.id,
          userId: a.userId,
          kind: "late",
          ref: a.id,
          day,
          minutes: a.lateMinutes,
          subject: `Late check-in on ${dateLabel(day)}`,
          you: `You checked in ${mins(a.lateMinutes)} late for your ${shift} shift on ${dateLabel(day)}${start}, at ${clock(ws.timeZone, a.checkInAt)}.`,
          them: `{name} checked in ${mins(a.lateMinutes)} late for their ${shift} shift on ${dateLabel(day)}${start}, at ${clock(ws.timeZone, a.checkInAt)}.`,
        });
      }
      if (!ws.breaks) continue;
      let totalMs = 0;
      for (const b of a.breaks) {
        const end = b.endedAt ?? now;
        const ms = end.getTime() - b.startedAt.getTime();
        totalMs += ms;
        if (b.maxMinutes === null || ms <= b.maxMinutes * 60_000 || end < since) continue;
        const took = Math.round(ms / 60_000);
        const name = b.typeName ? `${b.typeName} break` : "break";
        const state = b.endedAt ? "lasted" : "has lasted";
        out.push({
          workspaceId: ws.id,
          userId: a.userId,
          kind: "break_over",
          ref: b.id,
          day,
          minutes: took - b.maxMinutes,
          subject: `Break over the limit on ${dateLabel(day)}`,
          you: `Your ${name} on ${dateLabel(day)} ${state} ${mins(took)}; the limit is ${mins(b.maxMinutes)}.`,
          them: `{name}'s ${name} on ${dateLabel(day)} ${state} ${mins(took)}; the limit is ${mins(b.maxMinutes)}.`,
        });
      }
      const total = Math.round(totalMs / 60_000);
      const allowed = (a.shiftId ? allowance.get(a.shiftId) : undefined) ?? 60;
      const lastBreak = a.breaks.reduce<Date | null>((m, b) => {
        const e = b.endedAt ?? now;
        return !m || e > m ? e : m;
      }, null);
      if (total > allowed && lastBreak && lastBreak >= since) {
        out.push({
          workspaceId: ws.id,
          userId: a.userId,
          kind: "breaks_total",
          ref: a.id,
          day,
          minutes: total - allowed,
          subject: `Breaks over the allowance on ${dateLabel(day)}`,
          you: `Your breaks on ${dateLabel(day)} add up to ${mins(total)}; your ${shift} shift allows ${mins(allowed)}.`,
          them: `{name}'s breaks on ${dateLabel(day)} add up to ${mins(total)}; their ${shift} shift allows ${mins(allowed)}.`,
        });
      }
    }
  }

  if (ws.noShow) {
    const roster = await prisma.rosterEntry.findMany({
      where: { workspaceId: ws.id, date: days, shift: { archivedAt: null } },
      include: { shift: true },
    });
    const ended = roster.flatMap((e) => {
      const day = dateToDay(e.date);
      const w = shiftWindow(ws.timeZone, day, e.shift);
      return w.end <= now && w.end >= since ? [{ e, day, w }] : [];
    });
    if (ended.length) {
      const came = new Set(
        (
          await prisma.attendance.findMany({
            where: { workspaceId: ws.id, OR: ended.map(({ e }) => ({ userId: e.userId, date: e.date })) },
            select: { userId: true, date: true },
          })
        ).map((a) => `${a.userId}|${dateToDay(a.date)}`),
      );
      for (const { e, day, w } of ended) {
        if (came.has(`${e.userId}|${day}`)) continue;
        const when = `${clock(ws.timeZone, w.start)}–${clock(ws.timeZone, w.end)}`;
        out.push({
          workspaceId: ws.id,
          userId: e.userId,
          kind: "no_show",
          ref: e.id,
          day,
          minutes: 0,
          subject: `Missed shift on ${dateLabel(day)}`,
          you: `You were rostered for the ${e.shift.name} shift on ${dateLabel(day)} (${when}) and did not check in.`,
          them: `{name} was rostered for the ${e.shift.name} shift on ${dateLabel(day)} (${when}) and did not check in.`,
        });
      }
    }
  }
  return out;
}

/** Emails each new violation once. Returns how many violations were emailed. */
export async function runViolationEmails(now = new Date(), appUrl = process.env.APP_URL ?? "http://localhost:3000") {
  const workspaces = await prisma.workspace.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      timeZone: true,
      mailSettings: { select: { violationLate: true, violationNoShow: true, violationBreak: true } },
    },
  });
  let emailed = 0;
  for (const w of workspaces) {
    const s = w.mailSettings;
    const toggles = {
      late: s?.violationLate ?? true,
      noShow: s?.violationNoShow ?? true,
      breaks: s?.violationBreak ?? true,
    };
    if (!toggles.late && !toggles.noShow && !toggles.breaks) continue;
    if (!(await mailReady(w.id))) continue;
    const found = await findViolations({ id: w.id, timeZone: w.timeZone, ...toggles }, now);
    if (!found.length) continue;

    const people = await prisma.workspaceMember.findMany({
      where: { workspaceId: w.id, status: "ACTIVE", user: { isActive: true, isBot: false } },
      select: { userId: true, role: true, user: { select: { name: true, email: true } } },
    });
    const byId = new Map(people.map((p) => [p.userId, p]));
    const hr = people.filter((p) => p.role === "HR");
    const link = `${appUrl.replace(/\/$/, "")}/w/${w.slug}/attendance`;

    for (const v of found) {
      const person = byId.get(v.userId);
      if (!person || isProtectedRole(person.role) || person.role === "GUEST") continue;
      try {
        await prisma.violationNotice.create({
          data: {
            workspaceId: w.id,
            userId: v.userId,
            kind: v.kind,
            ref: v.ref,
            date: dayToDate(v.day),
            minutes: v.minutes,
          },
        });
      } catch (e) {
        if ((e as { code?: string }).code === "P2002") continue; // already emailed
        throw e;
      }
      const leads = await prisma.teamMember.findMany({
        where: { isLead: true, userId: { not: v.userId }, team: { workspaceId: w.id, members: { some: { userId: v.userId } } } },
        select: { userId: true },
      });
      const managers = new Map<string, (typeof people)[number]>();
      for (const p of hr) if (p.userId !== v.userId) managers.set(p.userId, p);
      for (const l of leads) {
        const p = byId.get(l.userId);
        if (p) managers.set(p.userId, p);
      }
      const name = person.user.name;
      const mails: QueuedMail[] = [
        {
          workspaceId: w.id,
          kind: "violation",
          to: person.user.email,
          toUserId: v.userId,
          subject: v.subject,
          text: `${v.you}\n\nIf there is a reason, add a note to your attendance for that day: ${link}\n\n${w.name}`,
          html: simpleHtml(v.subject, `${v.you}\n\nIf there is a reason, add a note to your attendance for that day.`, {
            label: "Open attendance",
            url: link,
          }),
        },
        ...[...managers.values()].map((m) => {
          const line = v.them.replace("{name}", name);
          return {
            workspaceId: w.id,
            kind: "violation",
            to: m.user.email,
            toUserId: m.userId,
            subject: `${v.subject}: ${name}`,
            text: `${line}\n\nYou are getting this as ${m.role === "HR" ? "HR" : "their team lead"}. Team board: ${link}\n\n${w.name}`,
            html: simpleHtml(
              `${v.subject}: ${name}`,
              `${line}\n\nYou are getting this as ${m.role === "HR" ? "HR" : "their team lead"}.`,
              { label: "Open the team board", url: link },
            ),
          };
        }),
      ];
      await queueEmails(mails);
      emailed++;
    }
  }
  // Notices only stop repeats; a month is plenty.
  await prisma.violationNotice.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 31 * 86_400_000) } } });
  return emailed;
}
