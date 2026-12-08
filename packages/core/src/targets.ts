import { Prisma, prisma, type TargetMetric, type TargetPeriod } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, scopeOf } from "./context";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { addDays, localDay, periodEnd, periodStart, zonedInstant } from "./zoned";

/**
 * Team targets and leaderboards. Leads count for the person who created them; conversions count for the person
 * the lead was assigned to when it was converted. Periods follow the workspace's time zone (weeks start Monday).
 */

export const TARGET_METRICS = ["LEADS_CREATED", "LEADS_CONVERTED"] as const;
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
  rows: { userId: string; name: string; value: number; rank: number }[];
}

/** Teams whose board the actor can open: teams they are in, or every team for workspace-wide lead or target managers. */
async function visibleTeams(actor: Actor): Promise<BoardTeamDTO[]> {
  const everything = scopeOf(actor, "targets.manage") === "all" || scopeOf(actor, "lead.manage") === "all";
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
    // Workspace-wide managers set any team's targets; others only those of teams they belong to.
    canSetTargets: targetScope === "all" || (["dept", "teams", "team"].includes(targetScope) && t.members.length > 0),
  }));
}

export async function leaderboardTeams(actor: Actor): Promise<BoardTeamDTO[]> {
  return visibleTeams(actor);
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
  metric: z.enum(TARGET_METRICS).default("LEADS_CONVERTED"),
  period: z.enum(TARGET_PERIODS).default("DAY"),
  /** 0 = current period, 1 = the one before, … */
  back: z.number().int().min(0).max(24).default(0),
});

export async function leaderboard(actor: Actor, input: unknown, now = new Date()): Promise<LeaderboardDTO> {
  const q = boardQuery.safeParse(input);
  if (!q.success) throw invalid("Choose a team.");
  const { teamId, metric, period, back } = q.data;
  const team = (await visibleTeams(actor)).find((t) => t.id === teamId);
  if (!team) throw notFound("Team not found.");
  const { timeZone: tz } = await prisma.workspace.findUniqueOrThrow({
    where: { id: actor.workspaceId },
    select: { timeZone: true },
  });

  let from = periodStart(period, localDay(tz, now));
  for (let i = 0; i < back; i++) from = periodStart(period, addDays(from, -1));
  const to = periodEnd(period, from);
  const since = zonedInstant(tz, from, 0);
  const until = zonedInstant(tz, to, 0);

  const members = await prisma.teamMember.findMany({
    where: { teamId, user: { isActive: true, memberships: { some: { workspaceId: actor.workspaceId, status: "ACTIVE" } } } },
    select: { userId: true, user: { select: { name: true } } },
  });
  const ids = members.map((m) => m.userId);
  const column = metric === "LEADS_CREATED" ? Prisma.sql`"createdById"` : Prisma.sql`"convertedById"`;
  const at = metric === "LEADS_CREATED" ? Prisma.sql`"createdAt"` : Prisma.sql`"convertedAt"`;
  const counts = ids.length
    ? await prisma.$queryRaw<{ userId: string; n: bigint }[]>`
        SELECT ${column} AS "userId", COUNT(*) AS n FROM "leads"
        WHERE "workspaceId" = ${actor.workspaceId}::uuid AND ${column} IN (${Prisma.join(ids)})
          AND ${at} >= ${since} AND ${at} < ${until}
        GROUP BY 1`
    : [];
  const byUser = new Map(counts.map((c) => [c.userId, Number(c.n)]));
  const sorted = members
    .map((m) => ({ userId: m.userId, name: m.user.name, value: byUser.get(m.userId) ?? 0 }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  // Ties share a rank (1, 2, 2, 4).
  const rows = sorted.map((r, i) => ({ ...r, rank: sorted.findIndex((x) => x.value === r.value) + 1 || i + 1 }));
  const target = await prisma.target.findUnique({ where: { teamId_metric_period: { teamId, metric, period } } });
  return {
    team,
    metric,
    period,
    from,
    to,
    target: target ? toTargetDTO(target) : null,
    total: rows.reduce((s, r) => s + r.value, 0),
    rows,
  };
}
