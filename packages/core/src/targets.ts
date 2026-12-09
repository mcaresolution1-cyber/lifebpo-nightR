import { prisma, type TargetMetric, type TargetPeriod } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, scopeOf } from "./context";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { addDays, localDay, periodEnd, periodStart } from "./zoned";

/**
 * Team targets and leaderboards. Team leads enter each person's daily results (sales and transfers); the board adds
 * them up over a day, week or month. Periods follow the workspace's time zone (weeks start Monday).
 */

export const TARGET_METRICS = ["SALES", "TRANSFERS"] as const;
export const TARGET_PERIODS = ["DAY", "WEEK", "MONTH"] as const;

export interface BoardTeamDTO {
  id: string;
  name: string;
  kind: "DEPARTMENT" | "LOCATION" | "CAMPAIGN";
  canSetTargets: boolean;
}

export interface TargetDTO {
  id: string;
  teamId: string;
  metric: TargetMetric;
  period: TargetPeriod;
  value: number;
  perPerson: number | null;
}

export interface LeaderboardDTO {
  team: BoardTeamDTO;
  metric: TargetMetric;
  period: TargetPeriod;
  /** Local days: first day of the period and the day after its last. */
  from: string;
  to: string;
  target: TargetDTO | null;
  total: number;
  /** Same people, previous period. While the period is still running, only its first days (as many as have passed). */
  previousTotal: number;
  /** True when the comparison covers only the days so far. */
  partial: boolean;
  rows: {
    userId: string;
    name: string;
    image: string | null;
    value: number;
    previous: number;
    rank: number;
    /** Daily values for trendDays (read-only, from the same results; for the small trend line). */
    trend: number[];
  }[];
  /** The days the trend covers: the period's days so far, or the last 7 days for a day board. */
  trendDays: string[];
}

export interface ScoreSheetDTO {
  teamId: string;
  metric: TargetMetric;
  day: string;
  rows: { userId: string; name: string; value: number | null }[];
}

/** Teams whose board the actor can open: teams they are in, or every team for workspace-wide target managers. */
async function visibleTeams(actor: Actor): Promise<BoardTeamDTO[]> {
  const everything = scopeOf(actor, "targets.manage") === "all";
  const teams = await prisma.team.findMany({
    where: { workspaceId: actor.workspaceId, ...(everything ? {} : { members: { some: { userId: actor.userId } } }) },
    include: { members: { where: { userId: actor.userId }, select: { userId: true } } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  const targetScope = scopeOf(actor, "targets.manage");
  return teams.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    // Workspace-wide managers set any team's targets and results; others only those of teams they belong to.
    canSetTargets: targetScope === "all" || (["dept", "teams", "team"].includes(targetScope) && t.members.length > 0),
  }));
}

/** Campaigns first: they are where results are counted. */
export async function leaderboardTeams(actor: Actor): Promise<BoardTeamDTO[]> {
  const order = { CAMPAIGN: 0, DEPARTMENT: 1, LOCATION: 2 } as const;
  return (await visibleTeams(actor)).sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
}

const toTargetDTO = (t: {
  id: string;
  teamId: string;
  metric: TargetMetric;
  period: TargetPeriod;
  value: number;
  perPerson: number | null;
}): TargetDTO => ({
  id: t.id,
  teamId: t.teamId,
  metric: t.metric,
  period: t.period,
  value: t.value,
  perPerson: t.perPerson,
});

export async function listTargets(actor: Actor, teamId: string): Promise<TargetDTO[]> {
  const team = (await visibleTeams(actor)).find((t) => t.id === teamId);
  if (!team) throw notFound("Team not found.");
  const rows = await prisma.target.findMany({ where: { teamId }, orderBy: [{ metric: "asc" }, { period: "asc" }] });
  return rows.map(toTargetDTO);
}

const targetInput = z.object({
  teamId: z.string().uuid(),
  metric: z.enum(TARGET_METRICS),
  period: z.enum(TARGET_PERIODS),
  /** 0 removes the target. */
  value: z.number().int().min(0).max(1_000_000),
  perPerson: z.number().int().min(1).max(100_000).nullish(),
});

export async function setTarget(actor: Actor, input: unknown): Promise<TargetDTO | null> {
  const parsed = targetInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Enter a target.");
  const d = parsed.data;
  const team = (await visibleTeams(actor)).find((t) => t.id === d.teamId);
  if (!team) throw notFound("Team not found.");
  if (!team.canSetTargets) throw forbidden("You cannot set targets for this team.");
  const key = { teamId_metric_period: { teamId: d.teamId, metric: d.metric, period: d.period } };
  const saved = await prisma.$transaction(async (tx) => {
    const row =
      d.value === 0
        ? (await tx.target.deleteMany({ where: { teamId: d.teamId, metric: d.metric, period: d.period } }), null)
        : await tx.target.upsert({
            where: key,
            create: {
              workspaceId: actor.workspaceId,
              teamId: d.teamId,
              metric: d.metric,
              period: d.period,
              value: d.value,
              perPerson: d.perPerson ?? null,
              updatedById: actor.userId,
            },
            update: { value: d.value, perPerson: d.perPerson ?? null, updatedById: actor.userId },
          });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: d.value === 0 ? "target.removed" : "target.set",
      targetType: "team",
      targetId: d.teamId,
      meta: { metric: d.metric, period: d.period, value: d.value, perPerson: d.perPerson ?? null },
    });
    return row;
  });
  realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "targets" });
  return saved ? toTargetDTO(saved) : null;
}

const boardQuery = z.object({
  teamId: z.string().uuid(),
  metric: z.enum(TARGET_METRICS).default("SALES"),
  period: z.enum(TARGET_PERIODS).default("DAY"),
  /** 0 = current period, 1 = the one before, … */
  back: z.number().int().min(0).max(24).default(0),
});

async function workspaceZone(workspaceId: string) {
  const { timeZone } = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { timeZone: true } });
  return timeZone;
}

/** Active workspace members of a team, by name. */
async function teamPeople(actor: Actor, teamId: string) {
  const members = await prisma.teamMember.findMany({
    where: { teamId, user: { isActive: true, memberships: { some: { workspaceId: actor.workspaceId, status: "ACTIVE" } } } },
    select: { userId: true, user: { select: { name: true, image: true } } },
  });
  return members
    .map((m) => ({ userId: m.userId, name: m.user.name, image: m.user.image }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function sums(teamId: string, metric: TargetMetric, userIds: string[], from: string, to: string) {
  if (!userIds.length) return new Map<string, number>();
  const rows = await prisma.score.groupBy({
    by: ["userId"],
    where: { teamId, metric, userId: { in: userIds }, day: { gte: dayDate(from), lt: dayDate(to) } },
    _sum: { value: true },
  });
  return new Map(rows.map((r) => [r.userId, r._sum.value ?? 0]));
}

const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** Each person's value per day over [from, to). */
async function daily(teamId: string, metric: TargetMetric, userIds: string[], days: string[]) {
  const out = new Map<string, number[]>(userIds.map((id) => [id, days.map(() => 0)]));
  if (!userIds.length || !days.length) return out;
  const rows = await prisma.score.findMany({
    where: { teamId, metric, userId: { in: userIds }, day: { gte: dayDate(days[0]!), lte: dayDate(days[days.length - 1]!) } },
    select: { userId: true, day: true, value: true },
  });
  const index = new Map(days.map((d, i) => [d, i]));
  for (const r of rows) {
    const i = index.get(r.day.toISOString().slice(0, 10));
    const list = out.get(r.userId);
    if (i !== undefined && list) list[i] = (list[i] ?? 0) + r.value;
  }
  return out;
}

export async function leaderboard(actor: Actor, input: unknown, now = new Date()): Promise<LeaderboardDTO> {
  const q = boardQuery.safeParse(input);
  if (!q.success) throw invalid("Choose a team.");
  const { teamId, metric, period, back } = q.data;
  const team = (await visibleTeams(actor)).find((t) => t.id === teamId);
  if (!team) throw notFound("Team not found.");
  const tz = await workspaceZone(actor.workspaceId);

  let from = periodStart(period, localDay(tz, now));
  for (let i = 0; i < back; i++) from = periodStart(period, addDays(from, -1));
  const to = periodEnd(period, from);
  const prevFrom = periodStart(period, addDays(from, -1));
  // A running week or month is compared with the same number of days at the start of the one before.
  const today = localDay(tz, now);
  const partial = back === 0 && period !== "DAY" && addDays(today, 1) < to;
  const daysSoFar = Math.round((dayDate(today).getTime() - dayDate(from).getTime()) / 86_400_000) + 1;
  const prevTo = partial ? (addDays(prevFrom, daysSoFar) < from ? addDays(prevFrom, daysSoFar) : from) : from;

  const people = await teamPeople(actor, teamId);
  const ids = people.map((p) => p.userId);
  // Trend: the period's days up to today (a day board shows the 7 days ending on it).
  const trendFrom = period === "DAY" ? addDays(from, -6) : from;
  const trendTo = period === "DAY" ? to : addDays(today, 1) < to ? addDays(today, 1) : to;
  const trendDays: string[] = [];
  for (let d = trendFrom; d < trendTo && trendDays.length < 31; d = addDays(d, 1)) trendDays.push(d);
  const [current, previous, trends] = await Promise.all([
    sums(teamId, metric, ids, from, to),
    sums(teamId, metric, ids, prevFrom, prevTo),
    daily(teamId, metric, ids, trendDays),
  ]);
  const sorted = people
    .map((p) => ({
      ...p,
      value: current.get(p.userId) ?? 0,
      previous: previous.get(p.userId) ?? 0,
      trend: trends.get(p.userId) ?? [],
    }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  // Ties share a rank (1, 2, 2, 4).
  const rows = sorted.map((r) => ({ ...r, rank: sorted.findIndex((x) => x.value === r.value) + 1 }));
  const target = await prisma.target.findUnique({ where: { teamId_metric_period: { teamId, metric, period } } });
  return {
    team,
    metric,
    period,
    from,
    to,
    target: target ? toTargetDTO(target) : null,
    total: rows.reduce((s, r) => s + r.value, 0),
    previousTotal: rows.reduce((s, r) => s + r.previous, 0),
    partial,
    rows,
    trendDays,
  };
}

const sheetQuery = z.object({
  teamId: z.string().uuid(),
  metric: z.enum(TARGET_METRICS),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a day.")
    .optional(),
});

/** One day's results for every person in a team, for the team lead to fill in. */
export async function scoreSheet(actor: Actor, input: unknown, now = new Date()): Promise<ScoreSheetDTO> {
  const q = sheetQuery.safeParse(input);
  if (!q.success) throw invalid(q.error.issues[0]?.message ?? "Choose a team.");
  const team = (await visibleTeams(actor)).find((t) => t.id === q.data.teamId);
  if (!team) throw notFound("Team not found.");
  if (!team.canSetTargets) throw forbidden("You cannot enter results for this team.");
  const day = q.data.day ?? localDay(await workspaceZone(actor.workspaceId), now);
  const people = await teamPeople(actor, team.id);
  const saved = await prisma.score.findMany({
    where: { teamId: team.id, metric: q.data.metric, day: dayDate(day) },
    select: { userId: true, value: true },
  });
  const byUser = new Map(saved.map((s) => [s.userId, s.value]));
  return {
    teamId: team.id,
    metric: q.data.metric,
    day,
    rows: people.map((p) => ({ userId: p.userId, name: p.name, value: byUser.get(p.userId) ?? null })),
  };
}

const scoresInput = z.object({
  teamId: z.string().uuid(),
  metric: z.enum(TARGET_METRICS),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a day."),
  /** null clears a person's result for the day. */
  entries: z
    .array(z.object({ userId: z.string().min(1), value: z.number().int().min(0).max(100_000).nullable() }))
    .min(1)
    .max(500),
});

export async function saveScores(actor: Actor, input: unknown, now = new Date()): Promise<ScoreSheetDTO> {
  const parsed = scoresInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Enter the results.");
  const d = parsed.data;
  const team = (await visibleTeams(actor)).find((t) => t.id === d.teamId);
  if (!team) throw notFound("Team not found.");
  if (!team.canSetTargets) throw forbidden("You cannot enter results for this team.");
  const tz = await workspaceZone(actor.workspaceId);
  const today = localDay(tz, now);
  if (d.day > today) throw invalid("Results can't be entered for a future day.");
  if (d.day < addDays(today, -62)) throw invalid("Results older than two months can't be changed.");
  const members = new Set((await teamPeople(actor, team.id)).map((p) => p.userId));
  const stranger = d.entries.find((e) => !members.has(e.userId));
  if (stranger) throw invalid("Results can only be entered for people in this team.");

  const day = dayDate(d.day);
  await prisma.$transaction(async (tx) => {
    for (const e of d.entries) {
      const key = { teamId_userId_metric_day: { teamId: team.id, userId: e.userId, metric: d.metric, day } };
      if (e.value === null) await tx.score.deleteMany({ where: key.teamId_userId_metric_day });
      else
        await tx.score.upsert({
          where: key,
          create: {
            workspaceId: actor.workspaceId,
            teamId: team.id,
            userId: e.userId,
            metric: d.metric,
            day,
            value: e.value,
            updatedById: actor.userId,
          },
          update: { value: e.value, updatedById: actor.userId },
        });
    }
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "scores.entered",
      targetType: "team",
      targetId: team.id,
      meta: { metric: d.metric, day: d.day, people: d.entries.length },
    });
  });
  realtime().toWorkspaces([actor.workspaceId], "ops:changed", { area: "targets" });
  return scoreSheet(actor, { teamId: team.id, metric: d.metric, day: d.day }, now);
}
