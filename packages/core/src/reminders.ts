import { type Prisma, prisma, type Reminder } from "@teamhub/db";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership, nextSeq, stampActivity } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { messageInclude, toMessageDTO } from "./message-dto";
import { assertCanPost } from "./messages";
import { type DeliveryDeps, notifyUser } from "./notifications";
import type { MessageDTO, ReminderDTO } from "./realtime-types";

export const REMINDER_REPEATS = ["NONE", "DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"] as const;
export type ReminderRepeat = (typeof REMINDER_REPEATS)[number];
const MAX_ACTIVE_REMINDERS = 200;

export function toReminderDTO(r: Reminder): ReminderDTO {
  return {
    id: r.id,
    conversationId: r.conversationId,
    messageId: r.messageId,
    text: r.text,
    repeat: r.repeat,
    timezone: r.timezone,
    nextRunAt: r.nextRunAt?.toISOString() ?? null,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

// ───────────────────────── recurrence ─────────────────────────

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
}

function wallClock(date: Date, timeZone: string): Wall {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
  } catch {
    return wallClock(date, "UTC");
  }
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: n("year"), m: n("month"), d: n("day"), h: n("hour"), min: n("minute") };
}

/** The instant a wall-clock time happens in a time zone (the later instant when a DST change repeats it). */
function fromWallClock(w: Wall, timeZone: string): Date {
  const target = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min);
  let t = target;
  for (let i = 0; i < 3; i++) {
    const seen = wallClock(new Date(t), timeZone);
    t += target - Date.UTC(seen.y, seen.m - 1, seen.d, seen.h, seen.min);
  }
  return new Date(t);
}

function addDays(w: Wall, days: number): Wall {
  const d = new Date(Date.UTC(w.y, w.m - 1, w.d + days));
  return { ...w, y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

const weekday = (w: Wall) => new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay();

function step(w: Wall, repeat: Exclude<ReminderRepeat, "NONE">, anchorDay: number): Wall {
  switch (repeat) {
    case "DAILY":
      return addDays(w, 1);
    case "WEEKLY":
      return addDays(w, 7);
    case "WEEKDAYS": {
      let next = addDays(w, 1);
      while (weekday(next) === 0 || weekday(next) === 6) next = addDays(next, 1);
      return next;
    }
    case "MONTHLY": {
      const y = w.m === 12 ? w.y + 1 : w.y;
      const m = w.m === 12 ? 1 : w.m + 1;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { ...w, y, m, d: Math.min(anchorDay, last) };
    }
  }
}

/**
 * The next time a recurring reminder is due after `after`, keeping its local time of day in `timeZone`
 * (so 09:00 stays 09:00 across daylight-saving changes). Monthly reminders keep their day of the month,
 * or the month's last day when it is shorter. Returns null for one-time reminders.
 */
export function nextOccurrence(
  previous: Date,
  repeat: ReminderRepeat,
  timeZone: string,
  after: Date,
  anchorDay?: number,
): Date | null {
  if (repeat === "NONE") return null;
  let w = wallClock(previous, timeZone);
  const day = anchorDay ?? w.d;
  for (let i = 0; i < 5000; i++) {
    w = step(w, repeat, day);
    const at = fromWallClock(w, timeZone);
    if (at > after) return at;
  }
  return null;
}

// ───────────────────────── reminders ─────────────────────────

export const reminderInput = z.object({
  text: z.string().trim().max(500, "Reminders can be at most 500 characters.").default(""),
  /** When it is first due (ISO time). */
  at: z.string().datetime({ offset: true }),
  repeat: z.enum(REMINDER_REPEATS).default("NONE"),
  /** Post the reminder in this conversation instead of reminding only me. */
  conversationId: z.string().uuid().nullish(),
  /** "Remind me about this message". */
  messageId: z.string().uuid().nullish(),
});

export async function createReminder(actor: Actor, input: unknown): Promise<ReminderDTO> {
  const parsed = reminderInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid reminder.");
  const d = parsed.data;
  const at = new Date(d.at);
  if (at.getTime() < Date.now() - 60_000) throw invalid("Choose a time in the future.");
  if (at.getTime() > Date.now() + 2 * 366 * 24 * 3600_000) throw invalid("Choose a time within two years.");
  if (d.conversationId && d.messageId) throw invalid("Choose a conversation or a message, not both.");

  let text = d.text;
  let stampIn: string | null = d.conversationId ?? null;
  if (d.conversationId) {
    const me = await loadMembership(actor, d.conversationId);
    assertCanPost(actor, me);
  }
  if (d.messageId) {
    const msg = await prisma.message.findUnique({
      where: { id: d.messageId },
      select: { conversationId: true, deletedAt: true, sender: { select: { name: true } } },
    });
    if (!msg || msg.deletedAt) throw notFound("Message not found.");
    await loadMembership(actor, msg.conversationId);
    stampIn = msg.conversationId;
    if (!text) text = `Message from ${msg.sender?.name ?? "TeamHub"}`;
  }
  if (!text) throw invalid("What should we remind you about?");
  const active = await prisma.reminder.count({ where: { userId: actor.userId, nextRunAt: { not: null } } });
  if (active >= MAX_ACTIVE_REMINDERS) throw invalid(`You can have at most ${MAX_ACTIVE_REMINDERS} upcoming reminders.`);

  const me = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { timezone: true } });
  const r = await prisma.reminder.create({
    data: {
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      conversationId: d.conversationId ?? null,
      messageId: d.messageId ?? null,
      text,
      repeat: d.repeat,
      timezone: me.timezone,
      firstRunAt: at,
      nextRunAt: at,
    },
  });
  realtime().toUsers([actor.userId], "reminders:changed", {});
  // The chat shows that a reminder was set and when it is due, not what it says (that stays with its owner).
  if (stampIn) {
    await stampActivity(stampIn, actor.userId, (n) => `${n} set a reminder.`, {
      type: "reminder_set",
      at: at.toISOString(),
      ...(d.messageId ? { messageId: d.messageId } : {}),
    });
  }
  return toReminderDTO(r);
}

/** My reminders in this workspace: upcoming first (soonest first), then recently delivered ones. */
export async function listReminders(actor: Actor): Promise<ReminderDTO[]> {
  const where = { workspaceId: actor.workspaceId, userId: actor.userId };
  const [upcoming, done] = await Promise.all([
    prisma.reminder.findMany({ where: { ...where, nextRunAt: { not: null } }, orderBy: { nextRunAt: "asc" }, take: 200 }),
    prisma.reminder.findMany({ where: { ...where, nextRunAt: null }, orderBy: { lastRunAt: "desc" }, take: 30 }),
  ]);
  return [...upcoming, ...done].map(toReminderDTO);
}

export async function deleteReminder(actor: Actor, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw notFound("Reminder not found.");
  const r = await prisma.reminder.findUnique({ where: { id } });
  if (!r || r.workspaceId !== actor.workspaceId) throw notFound("Reminder not found.");
  if (r.userId !== actor.userId) throw forbidden();
  await prisma.reminder.delete({ where: { id } });
  realtime().toUsers([actor.userId], "reminders:changed", {});
}

/** Moves a reminder to a new time ("snooze"). */
export async function snoozeReminder(actor: Actor, id: string, input: unknown): Promise<ReminderDTO> {
  const at = z
    .string()
    .datetime({ offset: true })
    .safeParse((input as { at?: unknown } | null)?.at);
  if (!at.success || new Date(at.data).getTime() < Date.now() - 60_000) throw invalid("Choose a time in the future.");
  if (!z.string().uuid().safeParse(id).success) throw notFound("Reminder not found.");
  const r = await prisma.reminder.findUnique({ where: { id } });
  if (!r || r.workspaceId !== actor.workspaceId) throw notFound("Reminder not found.");
  if (r.userId !== actor.userId) throw forbidden();
  const updated = await prisma.reminder.update({ where: { id }, data: { nextRunAt: new Date(at.data) } });
  realtime().toUsers([actor.userId], "reminders:changed", {});
  return toReminderDTO(updated);
}

// ───────────────────────── delivery (worker) ─────────────────────────

type Tx = Prisma.TransactionClient;

async function postSystem(tx: Tx, conversationId: string, body: string, meta: Record<string, unknown>) {
  const seq = await nextSeq(tx, conversationId);
  const msg = await tx.message.create({
    data: {
      conversationId,
      seq,
      senderId: null,
      clientMsgId: `reminder:${String(meta.reminderId)}:${seq}`,
      kind: "SYSTEM",
      body,
      meta: meta as Prisma.InputJsonValue,
    },
    include: messageInclude,
  });
  return toMessageDTO(msg);
}

/** The person's "message myself" conversation in a workspace, created when missing. */
async function selfConversation(tx: Tx, workspaceId: string, userId: string) {
  const dmKey = `SELF:${userId}`;
  const found = await tx.conversation.findUnique({ where: { workspaceId_dmKey: { workspaceId, dmKey } } });
  if (found) return { id: found.id, created: false };
  const conv = await tx.conversation.create({
    data: { workspaceId, kind: "SELF", dmKey, visibility: "PRIVATE", createdById: userId, members: { create: { userId } } },
  });
  return { id: conv.id, created: true };
}

/**
 * Delivers every reminder that is due. Safe to run on several workers at once: due rows are claimed with
 * SKIP LOCKED, and each is rescheduled (or finished) in the same transaction that posts it.
 */
export async function runDueReminders(deps: DeliveryDeps = {}, now = new Date()): Promise<number> {
  let delivered = 0;
  for (let batch = 0; batch < 20; batch++) {
    const work = await prisma.$transaction(
      async (tx) => {
        const due = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id"::text AS id FROM "reminders"
          WHERE "nextRunAt" IS NOT NULL AND "nextRunAt" <= ${now}
          ORDER BY "nextRunAt" LIMIT 25 FOR UPDATE SKIP LOCKED`;
        const out: { r: Reminder; message: MessageDTO | null; selfCreated: string | null; link: string | null; slug: string }[] =
          [];
        for (const { id } of due) {
          const r = await tx.reminder.findUniqueOrThrow({ where: { id } });
          const next = nextOccurrence(r.nextRunAt!, r.repeat, r.timezone, now, wallClock(r.firstRunAt, r.timezone).d);
          await tx.reminder.update({ where: { id }, data: { nextRunAt: next, lastRunAt: now } });
          const ws = await tx.workspace.findUnique({ where: { id: r.workspaceId }, select: { slug: true } });
          const member = await tx.workspaceMember.findFirst({
            where: { workspaceId: r.workspaceId, userId: r.userId, status: "ACTIVE", user: { isActive: true } },
          });
          if (!ws || !member) continue; // deactivated: drop silently

          if (r.conversationId) {
            const cm = await tx.conversationMember.findUnique({
              where: { conversationId_userId: { conversationId: r.conversationId, userId: r.userId } },
              include: { conversation: { select: { archivedAt: true } } },
            });
            if (!cm || cm.conversation.archivedAt) continue; // left the channel, or it was archived
            const message = await postSystem(tx, r.conversationId, `⏰ Reminder: ${r.text}`, {
              type: "reminder",
              reminderId: r.id,
              userId: r.userId,
            });
            out.push({ r, message, selfCreated: null, link: null, slug: ws.slug });
            continue;
          }
          // Personal: a note in "message myself", linking the message it is about (if still visible to them).
          let link: string | null = null;
          if (r.messageId) {
            const m = await tx.message.findUnique({ where: { id: r.messageId }, select: { conversationId: true } });
            const still =
              m &&
              (await tx.conversationMember.findUnique({
                where: { conversationId_userId: { conversationId: m.conversationId, userId: r.userId } },
              }));
            if (m && still) link = `/w/${ws.slug}/c/${m.conversationId}?msg=${r.messageId}`;
          }
          const self = await selfConversation(tx, r.workspaceId, r.userId);
          const message = await postSystem(tx, self.id, `⏰ Reminder: ${r.text}`, {
            type: "reminder",
            reminderId: r.id,
            userId: r.userId,
            ...(link ? { link } : {}),
          });
          out.push({ r, message, selfCreated: self.created ? self.id : null, link, slug: ws.slug });
        }
        return { count: due.length, out };
      },
      { timeout: 60_000 },
    );

    for (const { r, message, selfCreated, link, slug } of work.out) {
      if (selfCreated) realtime().joinConversation([r.userId], selfCreated);
      if (message) {
        realtime().toConversation(message.conversationId, "message:new", message);
        realtime().toUsers([r.userId], "conversation:changed", { conversationId: message.conversationId });
      }
      realtime().toUsers([r.userId], "reminders:changed", {});
      if (!r.conversationId) {
        await notifyUser(
          r.userId,
          {
            messageId: message?.id ?? null,
            conversationId: message?.conversationId ?? null,
            threadId: null,
            kind: "reminder",
            title: "Reminder",
            body: r.text,
            url: link ?? (message ? `/w/${slug}/c/${message.conversationId}?msg=${message.id}` : `/w/${slug}`),
          },
          deps,
          now,
        );
      }
      delivered++;
    }
    if (work.count < 25) break;
  }
  return delivered;
}
