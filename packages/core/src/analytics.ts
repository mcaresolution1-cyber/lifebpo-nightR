import { Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { type Actor, assertCan } from "./context";
import { invalid } from "./errors";
import { peopleInScope } from "./scope";

export interface AnalyticsDay {
  /** YYYY-MM-DD in the workspace time zone. */
  date: string;
  activeUsers: number;
  messages: number;
  todosCreated: number;
  todosDone: number;
}

export interface AnalyticsDTO {
  days: number;
  scope: "all" | "limited";
  people: number;
  daily: AnalyticsDay[];
  totals: {
    activeUsers: number;
    messages: number;
    todosCreated: number;
    todosDone: number;
    /** Done ÷ created in the period, 0–1 (null when nothing was created). */
    completionRate: number | null;
    overdue: number;
  };
  topChannels: { id: string; name: string; messages: number }[];
}

const TZ = "Asia/Karachi";

/**
 * Activity over the last 7, 30 or 90 days: active people (who posted), message volume and to-do completion.
 * Limited to the people my role reaches (an HOD sees their departments). Counts only; no message content.
 */
export async function getAnalytics(actor: Actor, daysRaw: unknown): Promise<AnalyticsDTO> {
  assertCan(actor, "analytics.view");
  const days = z.coerce
    .number()
    .pipe(z.union([z.literal(7), z.literal(30), z.literal(90)]))
    .safeParse(daysRaw ?? 30);
  if (!days.success) throw invalid("Choose 7, 30 or 90 days.");
  const n = days.data;
  const people = await peopleInScope(actor, "analytics.view");
  const ids = people === "all" ? null : [...people];
  const since = new Date(Date.now() - n * 86_400_000);
  const ws = actor.workspaceId;
  const userFilter = (col: Prisma.Sql) => (ids ? Prisma.sql`AND ${col} = ANY(${ids}::text[])` : Prisma.empty);

  const [msgRows, createdRows, doneRows, memberCount, overdue, top] = await Promise.all([
    prisma.$queryRaw<{ day: string; messages: bigint; active: bigint }[]>`
      SELECT to_char((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS day,
             count(*) AS messages, count(DISTINCT m."senderId") AS active
      FROM "messages" m JOIN "conversations" c ON c."id" = m."conversationId"
      WHERE c."workspaceId" = ${ws}::uuid AND m."createdAt" >= ${since} AND m."kind" IN ('TEXT', 'POLL')
        AND m."senderId" IS NOT NULL ${userFilter(Prisma.sql`m."senderId"`)}
      GROUP BY 1`,
    prisma.$queryRaw<{ day: string; n: bigint }[]>`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS day, count(*) AS n
      FROM "todos" WHERE "workspaceId" = ${ws}::uuid AND "createdAt" >= ${since}
        ${ids ? Prisma.sql`AND (coalesce("assigneeId", "createdById") = ANY(${ids}::text[]))` : Prisma.empty}
      GROUP BY 1`,
    prisma.$queryRaw<{ day: string; n: bigint }[]>`
      SELECT to_char(("completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS day, count(*) AS n
      FROM "todos" WHERE "workspaceId" = ${ws}::uuid AND "completedAt" >= ${since}
        ${ids ? Prisma.sql`AND (coalesce("assigneeId", "createdById") = ANY(${ids}::text[]))` : Prisma.empty}
      GROUP BY 1`,
    prisma.workspaceMember.count({
      where: { workspaceId: ws, status: "ACTIVE", ...(ids ? { userId: { in: ids } } : {}) },
    }),
    prisma.todo.count({
      where: {
        workspaceId: ws,
        status: { not: "DONE" },
        dueAt: { lt: new Date() },
        ...(ids ? { OR: [{ assigneeId: { in: ids } }, { assigneeId: null, createdById: { in: ids } }] } : {}),
      },
    }),
    // Busiest channels the viewer can see (public ones, and private ones they belong to).
    prisma.$queryRaw<{ id: string; name: string | null; messages: bigint }[]>`
      SELECT c."id", c."name", count(*) AS messages
      FROM "messages" m JOIN "conversations" c ON c."id" = m."conversationId"
      WHERE c."workspaceId" = ${ws}::uuid AND c."kind" = 'CHANNEL' AND m."createdAt" >= ${since}
        AND m."kind" IN ('TEXT', 'POLL') ${userFilter(Prisma.sql`m."senderId"`)}
        AND (c."visibility" = 'PUBLIC' OR EXISTS (
          SELECT 1 FROM "conversation_members" cm WHERE cm."conversationId" = c."id" AND cm."userId" = ${actor.userId}))
      GROUP BY c."id", c."name" ORDER BY messages DESC LIMIT 5`,
  ]);

  const activeTotal = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(DISTINCT m."senderId") AS n
    FROM "messages" m JOIN "conversations" c ON c."id" = m."conversationId"
    WHERE c."workspaceId" = ${ws}::uuid AND m."createdAt" >= ${since} AND m."kind" IN ('TEXT', 'POLL')
      AND m."senderId" IS NOT NULL ${userFilter(Prisma.sql`m."senderId"`)}`;

  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const byDay = (rows: { day: string; n: bigint }[]) => new Map(rows.map((r) => [r.day, Number(r.n)]));
  const msgs = new Map(msgRows.map((r) => [r.day, r]));
  const created = byDay(createdRows);
  const done = byDay(doneRows);
  const daily: AnalyticsDay[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = fmt.format(new Date(Date.now() - i * 86_400_000));
    daily.push({
      date,
      activeUsers: Number(msgs.get(date)?.active ?? 0),
      messages: Number(msgs.get(date)?.messages ?? 0),
      todosCreated: created.get(date) ?? 0,
      todosDone: done.get(date) ?? 0,
    });
  }
  const sum = (k: keyof Omit<AnalyticsDay, "date">) => daily.reduce((a, d) => a + d[k], 0);
  const todosCreated = sum("todosCreated");
  const todosDone = sum("todosDone");
  return {
    days: n,
    scope: ids ? "limited" : "all",
    people: memberCount,
    daily,
    totals: {
      activeUsers: Number(activeTotal[0]?.n ?? 0),
      messages: sum("messages"),
      todosCreated,
      todosDone,
      completionRate: todosCreated ? Math.min(1, todosDone / todosCreated) : null,
      overdue,
    },
    topChannels: top.map((t) => ({ id: t.id, name: t.name ?? "channel", messages: Number(t.messages) })),
  };
}
