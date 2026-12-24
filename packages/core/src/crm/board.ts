import { forbidden } from "../errors";
import { type Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { invalid } from "../errors";
import { addDays, weekday, zonedInstant } from "../zoned";
import { businessDay, type CrmActor, crmSettings } from "./access";
import { parseDate } from "./form";
import type { LeadStatusName } from "./types";

export interface CloserRow {
  userId: string;
  name: string;
  image: string | null;
  rank: number;
  /** Sales: deals closed, credited on the business day of the first Deal Closed. */
  closed: number;
  premiumCents: number;
  submitted: number;
  verified: number;
  /** closed / submitted, 0–100 (null when nothing was submitted). */
  conversion: number | null;
}

export interface WriterRow {
  userId: string;
  name: string;
  image: string | null;
  rank: number;
  handled: number;
  closed: number;
  /** Average minutes from assignment to the first outcome. */
  avgMinutes: number | null;
  returns: number;
}

/** One submitted application on the board: who submitted it, when, and where it stands. No other client data. */
export interface SubmissionRow {
  id: string;
  clientName: string;
  closer: string;
  writer: string | null;
  agency: string | null;
  submittedAt: string;
  status: LeadStatusName;
}

export interface CrmBoardDTO {
  from: string;
  to: string;
  timeZone: string;
  totals: { closed: number; premiumCents: number; submitted: number };
  closers: CloserRow[];
  writers: WriterRow[];
  teams: { id: string; name: string; kind: string }[];
  /** Applications submitted in the period, newest first: for writing agents, leaders and admins only. */
  submissions: SubmissionRow[] | null;
}

const SUBMISSIONS_SHOWN = 200;

const input = z.object({
  period: z.enum(["today", "week", "month", "custom"]).default("today"),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  teamId: z.string().uuid().optional().or(z.literal("")),
});

/** Leaderboard: closers ranked by sales (deals closed, then premium); writing agents by deals closed. No client data. */
export async function crmLeaderboard(actor: CrmActor, raw: unknown, now = new Date()): Promise<CrmBoardDTO> {
  // The company's sales board is not part of a partner agency's portal.
  if (actor.agencyId) throw forbidden();
  const p = input.safeParse(raw);
  if (!p.success) throw invalid("Invalid filters.");
  const s = await crmSettings(actor.workspaceId);
  const today = businessDay(s, now);
  let from = today;
  let to = today;
  if (p.data.period === "week") from = addDays(today, -((weekday(today) + 6) % 7)); // weeks start on Monday
  if (p.data.period === "month") from = `${today.slice(0, 8)}01`;
  if (p.data.period === "custom") {
    const f = p.data.from && parseDate(p.data.from);
    const t = p.data.to && parseDate(p.data.to);
    if (!f || !t || f > t) throw invalid("Choose a valid date range.");
    if (addDays(f, 366) < t) throw invalid("Choose a range of at most a year.");
    from = f;
    to = t;
  }
  const start = zonedInstant(s.timeZone, from, s.dayStartMinute);
  const end = zonedInstant(s.timeZone, addDays(to, 1), s.dayStartMinute);
  const teamId = p.data.teamId || undefined;
  const team: Prisma.LeadWhereInput = teamId ? { teamId } : {};
  const ws = actor.workspaceId;

  // Writing agents (who verify), leaders and admins see the list of submissions; closers see only the rankings.
  const seesSubmissions = actor.crm.role !== "CLOSER";
  const [closedLeads, submitted, verifiedEvents, writerOutcomes, returnEvents, people, teams, submissions] = await Promise.all([
    prisma.lead.findMany({
      where: { workspaceId: ws, ...team, creditDay: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      select: { closerId: true, writerId: true, monthlyPremiumCents: true },
    }),
    prisma.lead.groupBy({
      by: ["closerId"],
      where: { workspaceId: ws, ...team, submittedAt: { gte: start, lt: end } },
      _count: true,
    }),
    prisma.leadEvent.findMany({
      where: { toStatus: "VERIFIED", createdAt: { gte: start, lt: end }, lead: { workspaceId: ws, ...team } },
      select: { leadId: true, lead: { select: { closerId: true } } },
      distinct: ["leadId"],
    }),
    prisma.lead.findMany({
      where: { workspaceId: ws, ...team, writerId: { not: null }, outcomeAt: { gte: start, lt: end } },
      select: { writerId: true, assignedAt: true, outcomeAt: true },
    }),
    prisma.leadEvent.findMany({
      where: { kind: "returned", createdAt: { gte: start, lt: end }, lead: { workspaceId: ws, ...team } },
      select: { actorId: true },
    }),
    prisma.crmMember.findMany({
      where: {
        workspaceId: ws,
        role: { in: ["CLOSER", "WRITER", "LEADER"] },
        status: { in: ["ACTIVE", "PENDING"] },
        ...(teamId ? { teamId } : {}),
      },
      include: { user: { select: { name: true, image: true } } },
    }),
    prisma.team.findMany({
      where: { workspaceId: ws },
      select: { id: true, name: true, kind: true },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
    seesSubmissions
      ? prisma.lead.findMany({
          where: { workspaceId: ws, ...team, submittedAt: { gte: start, lt: end } },
          select: {
            id: true,
            clientName: true,
            status: true,
            submittedAt: true,
            closer: { select: { name: true } },
            writer: { select: { name: true } },
            agency: { select: { name: true } },
          },
          orderBy: { submittedAt: "desc" },
          take: SUBMISSIONS_SHOWN,
        })
      : null,
  ]);

  const names = new Map(people.map((m) => [m.userId, { name: m.user.name, image: m.user.image }]));
  const missing = [
    ...new Set([
      ...closedLeads.map((l) => l.closerId),
      ...submitted.map((g) => g.closerId),
      ...closedLeads.flatMap((l) => (l.writerId ? [l.writerId] : [])),
    ]),
  ].filter((id) => !names.has(id));
  if (missing.length) {
    for (const u of await prisma.user.findMany({
      where: { id: { in: missing } },
      select: { id: true, name: true, image: true },
    })) {
      names.set(u.id, { name: u.name, image: u.image });
    }
  }

  const closers = new Map<string, Omit<CloserRow, "rank" | "name" | "image" | "conversion">>();
  const c = (id: string) => {
    let r = closers.get(id);
    if (!r) closers.set(id, (r = { userId: id, closed: 0, premiumCents: 0, submitted: 0, verified: 0 }));
    return r;
  };
  for (const m of people) if (m.role === "CLOSER") c(m.userId);
  for (const l of closedLeads) {
    const r = c(l.closerId);
    r.closed++;
    r.premiumCents += l.monthlyPremiumCents ?? 0;
  }
  for (const g of submitted) c(g.closerId).submitted += g._count;
  for (const e of verifiedEvents) c(e.lead.closerId).verified++;

  const writers = new Map<string, Omit<WriterRow, "rank" | "name" | "image" | "avgMinutes"> & { minutes: number[] }>();
  const w = (id: string) => {
    let r = writers.get(id);
    if (!r) writers.set(id, (r = { userId: id, handled: 0, closed: 0, returns: 0, minutes: [] }));
    return r;
  };
  for (const m of people) if (m.role === "WRITER") w(m.userId);
  for (const o of writerOutcomes) {
    const r = w(o.writerId!);
    r.handled++;
    if (o.assignedAt && o.outcomeAt && o.outcomeAt > o.assignedAt)
      r.minutes.push((o.outcomeAt.getTime() - o.assignedAt.getTime()) / 60_000);
  }
  for (const l of closedLeads) if (l.writerId) w(l.writerId).closed++;
  for (const e of returnEvents) if (writers.has(e.actorId)) w(e.actorId).returns++;

  const rank = <T extends { rank: number }>(rows: T[], key: (r: T) => number[]) => {
    rows.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i]! - ka[i]!;
      return 0;
    });
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      r.rank = prev && key(prev).join() === key(r).join() ? prev.rank : i + 1;
    });
    return rows;
  };

  const closerRows = rank(
    [...closers.values()].map((r): CloserRow => ({
      ...r,
      rank: 0,
      name: names.get(r.userId)?.name ?? "Former member",
      image: names.get(r.userId)?.image ?? null,
      conversion: r.submitted ? Math.round((r.closed / r.submitted) * 1000) / 10 : null,
    })),
    (r) => [r.closed, r.premiumCents, r.submitted],
  ).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

  const writerRows = rank(
    [...writers.values()].map(({ minutes, ...r }): WriterRow => ({
      ...r,
      rank: 0,
      name: names.get(r.userId)?.name ?? "Former member",
      image: names.get(r.userId)?.image ?? null,
      avgMinutes: minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null,
    })),
    (r) => [r.closed, r.handled],
  ).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

  return {
    from,
    to,
    timeZone: s.timeZone,
    totals: {
      closed: closedLeads.length,
      premiumCents: closedLeads.reduce((a, l) => a + (l.monthlyPremiumCents ?? 0), 0),
      submitted: submitted.reduce((a, g) => a + g._count, 0),
    },
    closers: closerRows,
    writers: writerRows,
    teams,
    submissions:
      submissions?.map((l) => ({
        id: l.id,
        clientName: l.clientName,
        closer: l.closer.name,
        writer: l.writer?.name ?? null,
        agency: l.agency?.name ?? null,
        submittedAt: l.submittedAt!.toISOString(),
        status: l.status,
      })) ?? null,
  };
}
