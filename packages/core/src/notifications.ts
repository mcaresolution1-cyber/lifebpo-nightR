import { type NotificationPref, prisma } from "@teamhub/db";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership } from "./conversations";
import { invalid } from "./errors";
import { realtime } from "./events";
import { escapeHtml, type Mail } from "./mail";
import type { CustomStatusDTO, NotificationDTO, NotificationPrefsDTO, NotifyLevelDTO } from "./realtime-types";

// ───────────────────────── preferences ─────────────────────────

/** Notification sounds the client can synthesize (no audio files are shipped). */
export const NOTIFICATION_SOUNDS = ["chime", "pop", "bell", "soft", "none"] as const;

const DEFAULT_PREFS: NotificationPrefsDTO = {
  desktop: true,
  sound: "chime",
  dndEnabled: false,
  dndStart: "22:00",
  dndEnd: "07:00",
  dndDays: [0, 1, 2, 3, 4, 5, 6],
  dndUntil: null,
  emailDigest: "OFF",
  watchUserIds: [],
};

export function toPrefsDTO(p: NotificationPref | null): NotificationPrefsDTO {
  if (!p) return { ...DEFAULT_PREFS };
  return {
    desktop: p.desktop,
    sound: p.sound,
    dndEnabled: p.dndEnabled,
    dndStart: p.dndStart,
    dndEnd: p.dndEnd,
    dndDays: p.dndDays,
    dndUntil: p.dndUntil?.toISOString() ?? null,
    emailDigest: p.emailDigest,
    watchUserIds: p.watchUserIds,
  };
}

export async function getNotificationPrefs(userId: string): Promise<NotificationPrefsDTO> {
  return toPrefsDTO(await prisma.notificationPref.findUnique({ where: { userId } }));
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour).");

export const prefsInput = z
  .object({
    desktop: z.boolean(),
    sound: z.enum(NOTIFICATION_SOUNDS),
    dndEnabled: z.boolean(),
    dndStart: hhmm,
    dndEnd: hhmm,
    dndDays: z.array(z.number().int().min(0).max(6)).max(7),
    dndUntil: z.string().datetime().nullable(),
    emailDigest: z.enum(["OFF", "HOURLY", "DAILY"]),
    watchUserIds: z.array(z.string().min(1).max(64)).max(50),
  })
  .partial()
  .strict();

/** Updates my preferences (any subset) and syncs them to my other devices. */
export async function updateNotificationPrefs(actor: Actor, input: unknown): Promise<NotificationPrefsDTO> {
  const parsed = prefsInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid preferences.");
  const data = parsed.data;
  if (data.dndStart !== undefined && data.dndEnd !== undefined && data.dndStart === data.dndEnd) {
    throw invalid("Do Not Disturb must start and end at different times.");
  }
  let watch = data.watchUserIds;
  if (watch) {
    // Only coworkers from this workspace can be watched.
    const found = await prisma.workspaceMember.findMany({
      where: { workspaceId: actor.workspaceId, userId: { in: watch }, status: "ACTIVE" },
      select: { userId: true },
    });
    const ok = new Set(found.map((f) => f.userId));
    watch = [...new Set(watch)].filter((id) => ok.has(id) && id !== actor.userId);
  }
  const values = {
    ...data,
    ...(watch ? { watchUserIds: watch } : {}),
    ...(data.dndDays ? { dndDays: [...new Set(data.dndDays)].sort() } : {}),
    ...(data.dndUntil !== undefined ? { dndUntil: data.dndUntil ? new Date(data.dndUntil) : null } : {}),
  };
  const row = await prisma.notificationPref.upsert({
    where: { userId: actor.userId },
    create: { userId: actor.userId, ...values },
    update: values,
  });
  const dto = toPrefsDTO(row);
  realtime().toUsers([actor.userId], "prefs:changed", dto);
  return dto;
}

const zonedParts = (date: Date, timeZone: string) => {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
  } catch {
    return zonedParts(date, "UTC");
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
};

const toMinutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/**
 * Do Not Disturb: paused until a time, or inside the weekly schedule in the user's timezone.
 * An overnight window (22:00 → 07:00) belongs to the day it starts: Friday 22:00 → Saturday 07:00 is "Friday".
 */
export function isDndActive(
  prefs: Pick<NotificationPrefsDTO, "dndEnabled" | "dndStart" | "dndEnd" | "dndDays" | "dndUntil">,
  timeZone: string,
  now = new Date(),
): boolean {
  if (prefs.dndUntil && new Date(prefs.dndUntil) > now) return true;
  if (!prefs.dndEnabled || prefs.dndStart === prefs.dndEnd) return false;
  const { day, minutes } = zonedParts(now, timeZone);
  const start = toMinutes(prefs.dndStart);
  const end = toMinutes(prefs.dndEnd);
  if (start < end) return prefs.dndDays.includes(day) && minutes >= start && minutes < end;
  if (minutes >= start) return prefs.dndDays.includes(day);
  if (minutes < end) return prefs.dndDays.includes((day + 6) % 7);
  return false;
}

// ───────────────────────── profile settings ─────────────────────────

export const LOCALES = ["en", "ur"] as const;
export type Locale = (typeof LOCALES)[number];

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function updateUserSettings(userId: string, input: { locale?: string; timezone?: string }) {
  const data: { locale?: string; timezone?: string } = {};
  if (input.locale !== undefined) {
    if (!(LOCALES as readonly string[]).includes(input.locale)) throw invalid("Unsupported language.");
    data.locale = input.locale;
  }
  if (input.timezone !== undefined) {
    if (!isTimeZone(input.timezone)) throw invalid("Unknown time zone.");
    data.timezone = input.timezone;
  }
  await prisma.user.update({ where: { id: userId }, data });
}

// ───────────────────────── custom status ─────────────────────────

export function toStatusDTO(
  u: { statusEmoji: string | null; statusText: string | null; statusExpiresAt: Date | null },
  now = new Date(),
): CustomStatusDTO | null {
  if (!u.statusEmoji && !u.statusText) return null;
  if (u.statusExpiresAt && u.statusExpiresAt <= now) return null;
  return { emoji: u.statusEmoji, text: u.statusText, expiresAt: u.statusExpiresAt?.toISOString() ?? null };
}

const statusInput = z.object({
  emoji: z.string().max(16).nullable(),
  text: z.string().trim().max(100).nullable(),
  expiresAt: z.string().datetime().nullable(),
});

/** Sets or clears (`null`) my custom status and tells everyone in my workspaces. */
export async function setCustomStatus(actor: Actor, input: unknown): Promise<CustomStatusDTO | null> {
  let status: z.infer<typeof statusInput> | null = null;
  if (input !== null) {
    const parsed = statusInput.safeParse(input);
    if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid status.");
    status = parsed.data;
    if (status.emoji && !/^\p{Extended_Pictographic}/u.test(status.emoji)) throw invalid("Pick an emoji from the list.");
    if (status.expiresAt && new Date(status.expiresAt) <= new Date()) throw invalid("Pick a time in the future.");
    if (!status.emoji && !status.text) status = null;
  }
  const user = await prisma.user.update({
    where: { id: actor.userId },
    data: {
      statusEmoji: status?.emoji ?? null,
      statusText: status?.text || null,
      statusExpiresAt: status?.expiresAt ? new Date(status.expiresAt) : null,
    },
  });
  const dto = toStatusDTO(user);
  const workspaces = await prisma.workspaceMember.findMany({
    where: { userId: actor.userId, status: "ACTIVE" },
    select: { workspaceId: true },
  });
  realtime().toWorkspaces(
    workspaces.map((w) => w.workspaceId),
    "status:changed",
    { userId: actor.userId, status: dto },
  );
  return dto;
}

// ───────────────────────── per-chat settings ─────────────────────────

const chatNotifyInput = z
  .object({
    level: z.enum(["DEFAULT", "ALL", "MENTIONS", "NONE"]),
    mutedUntil: z.string().datetime().nullable(),
  })
  .partial()
  .strict();

/** My notification level and mute for one chat. */
export async function setConversationNotify(actor: Actor, conversationId: string, input: unknown) {
  await loadMembership(actor, conversationId);
  const parsed = chatNotifyInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid setting.");
  const { level, mutedUntil } = parsed.data;
  const row = await prisma.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    data: {
      ...(level ? { notifyLevel: level } : {}),
      ...(mutedUntil !== undefined ? { mutedUntil: mutedUntil ? new Date(mutedUntil) : null } : {}),
    },
  });
  realtime().toUsers([actor.userId], "conversation:changed", { conversationId });
  return { notifyLevel: row.notifyLevel as NotifyLevelDTO, mutedUntil: row.mutedUntil?.toISOString() ?? null };
}

// ───────────────────────── web push subscriptions ─────────────────────────

/** VAPID public key for browsers; null when push is not configured (the option is then hidden). */
export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : null;
}

const pushInput = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine((u) => u.startsWith("https://"), "Push endpoints must use HTTPS."),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(64) }),
});

export async function savePushSubscription(userId: string, input: unknown, userAgent: string | null) {
  if (!vapidPublicKey()) throw invalid("Push notifications are not set up on this server.");
  const parsed = pushInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid push subscription.");
  const { endpoint, keys } = parsed.data;
  // An endpoint belongs to one browser profile; if someone else signs in there, it moves to them.
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: userAgent?.slice(0, 300) ?? null },
    update: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent: userAgent?.slice(0, 300) ?? null },
  });
}

export async function deletePushSubscription(userId: string, endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

// ───────────────────────── message notifications ─────────────────────────

export interface PlannedNotification {
  userId: string;
  notification: NotificationDTO;
}

const preview = (body: string, files: number) => {
  const text = body.replace(/\s+/g, " ").trim();
  if (text) return text.length > 180 ? `${text.slice(0, 179)}…` : text;
  return files ? `📎 ${files === 1 ? "Sent a file" : `Sent ${files} files`}` : "";
};

/**
 * Who should be told about a new message, following each person's chat level, mute, Do Not Disturb and
 * thread follows. Senders, deactivated people and people who left are never notified.
 */
export async function planMessageNotifications(messageId: string, now = new Date()): Promise<PlannedNotification[]> {
  const msg = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      sender: { select: { name: true } },
      mentions: true,
      attachments: { select: { id: true } },
      conversation: {
        select: {
          id: true,
          kind: true,
          name: true,
          workspaceId: true,
          workspace: { select: { slug: true } },
          members: {
            include: {
              user: { select: { id: true, name: true, isActive: true, timezone: true, notificationPref: true } },
            },
          },
        },
      },
    },
  });
  if (!msg || msg.kind === "SYSTEM" || msg.deletedAt || !msg.senderId) return [];
  const conv = msg.conversation;
  const active = new Set(
    (
      await prisma.workspaceMember.findMany({
        where: { workspaceId: conv.workspaceId, status: "ACTIVE", userId: { in: conv.members.map((m) => m.userId) } },
        select: { userId: true },
      })
    ).map((r) => r.userId),
  );
  const directMentions = new Set(msg.mentions.filter((m) => m.kind === "USER").map((m) => m.userId));
  const groupMention = conv.kind === "CHANNEL" && msg.mentions.some((m) => m.kind === "CHANNEL" || m.kind === "ALL");
  const followers = msg.parentId
    ? new Set(
        (await prisma.threadSubscription.findMany({ where: { messageId: msg.parentId }, select: { userId: true } })).map(
          (t) => t.userId,
        ),
      )
    : null;

  const sender = msg.sender?.name ?? "Someone";
  const groupName =
    conv.kind === "GROUP"
      ? conv.members
          .filter((m) => m.userId !== msg.senderId)
          .map((m) => m.user.name.split(" ")[0])
          .slice(0, 3)
          .join(", ")
      : "";
  const where = conv.kind === "CHANNEL" ? ` in #${conv.name ?? "channel"}` : conv.kind === "GROUP" ? ` in ${groupName}` : "";
  const body = preview(msg.body, msg.attachments.length);
  const url = `/w/${conv.workspace.slug}/c/${conv.id}?msg=${msg.id}${msg.parentId ? `&thread=${msg.parentId}` : ""}`;

  const out: PlannedNotification[] = [];
  for (const m of conv.members) {
    const userId = m.userId;
    if (userId === msg.senderId || !m.user.isActive || !active.has(userId)) continue;
    const direct = directMentions.has(userId);
    const mentioned = direct || groupMention;
    const level = m.notifyLevel === "DEFAULT" ? (conv.kind === "CHANNEL" ? "MENTIONS" : "ALL") : m.notifyLevel;
    if (level === "NONE") continue;
    if (m.mutedUntil && m.mutedUntil > now && !direct) continue;

    let kind: NotificationDTO["kind"] | null = null;
    if (msg.parentId) {
      // Thread replies reach the people following the thread, and anyone mentioned in them.
      if (mentioned) kind = "mention";
      else if (followers?.has(userId)) kind = "thread";
    } else if (mentioned) kind = "mention";
    else if (level === "ALL") kind = conv.kind === "CHANNEL" ? "message" : "direct";
    if (!kind) continue;

    const prefs = toPrefsDTO(m.user.notificationPref);
    if (isDndActive(prefs, m.user.timezone, now)) continue;

    out.push({
      userId,
      notification: {
        messageId: msg.id,
        conversationId: conv.id,
        threadId: msg.parentId,
        kind,
        title: kind === "thread" ? `${sender} replied in a thread${where}` : `${sender}${where}`,
        body,
        url,
      },
    });
  }
  return out;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Sends one Web Push message. Returns "gone" when the browser unsubscribed (the subscription is then deleted). */
export type PushSender = (target: PushTarget, payload: string) => Promise<"ok" | "gone">;

/**
 * Delivers a new message's notifications: an in-app event to every open device, and Web Push to people with
 * no device connected (`isOnline` says who is).
 */
export interface DeliveryDeps {
  push?: PushSender | null;
  isOnline?: (userIds: string[]) => Promise<Set<string>>;
}

export async function deliverMessageNotifications(
  messageId: string,
  deps: DeliveryDeps = {},
): Promise<{ notified: number; pushed: number }> {
  return deliverNotifications(await planMessageNotifications(messageId), deps);
}

/**
 * Notifies one person (to-do assignments, reminders) unless they are deactivated or in Do Not Disturb.
 * With `deps.push`, people with no device connected get a Web Push message.
 */
export async function notifyUser(userId: string, notification: NotificationDTO, deps: DeliveryDeps = {}, now = new Date()) {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, timezone: true, notificationPref: true },
  });
  if (!u?.isActive || isDndActive(toPrefsDTO(u.notificationPref), u.timezone, now)) return { notified: 0, pushed: 0 };
  return deliverNotifications([{ userId, notification }], deps);
}

/** Sends planned notifications: an in-app event to every open device, and Web Push to people with none connected. */
export async function deliverNotifications(
  plan: PlannedNotification[],
  deps: DeliveryDeps = {},
): Promise<{ notified: number; pushed: number }> {
  for (const p of plan) realtime().toUsers([p.userId], "notification", p.notification);
  if (!deps.push || plan.length === 0) return { notified: plan.length, pushed: 0 };

  const online = deps.isOnline ? await deps.isOnline(plan.map((p) => p.userId)) : new Set<string>();
  const offline = plan.filter((p) => !online.has(p.userId));
  if (!offline.length) return { notified: plan.length, pushed: 0 };
  const subs = await prisma.pushSubscription.findMany({ where: { userId: { in: offline.map((p) => p.userId) } } });
  let pushed = 0;
  await Promise.all(
    subs.map(async (s) => {
      const p = offline.find((o) => o.userId === s.userId)!;
      try {
        const result = await deps.push!(s, JSON.stringify(p.notification));
        if (result === "gone") await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
        else {
          pushed++;
          await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
        }
      } catch (e) {
        console.error(`[notify] push to ${new URL(s.endpoint).host} failed:`, e instanceof Error ? e.message : e);
      }
    }),
  );
  return { notified: plan.length, pushed };
}

// ───────────────────────── email digest ─────────────────────────

const DIGEST_WINDOW = { HOURLY: 60 * 60_000, DAILY: 24 * 60 * 60_000 } as const;
const DIGEST_MAX_ITEMS = 20;

interface DigestItem {
  conversationId: string;
  conversation: string;
  sender: string;
  body: string;
  createdAt: Date;
  url: string;
}

/**
 * Sends the email digest to everyone whose hourly/daily digest is due: unread mentions and direct messages
 * received since their last digest. Nothing is sent when there is nothing unread.
 */
export async function runEmailDigests(
  send: (mail: Mail) => Promise<unknown>,
  opts: { now?: Date; appUrl?: string; appName?: string } = {},
): Promise<{ sent: number }> {
  const now = opts.now ?? new Date();
  const appUrl = (opts.appUrl ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const appName = opts.appName ?? process.env.NEXT_PUBLIC_APP_NAME ?? "TeamHub";
  const due = await prisma.notificationPref.findMany({
    where: {
      emailDigest: { not: "OFF" },
      user: { isActive: true },
      OR: [
        { digestSentAt: null },
        { emailDigest: "HOURLY", digestSentAt: { lte: new Date(now.getTime() - DIGEST_WINDOW.HOURLY) } },
        { emailDigest: "DAILY", digestSentAt: { lte: new Date(now.getTime() - DIGEST_WINDOW.DAILY) } },
      ],
    },
    include: { user: { select: { id: true, email: true, name: true } } },
    take: 500,
  });
  let sent = 0;
  for (const pref of due) {
    const window = DIGEST_WINDOW[pref.emailDigest as "HOURLY" | "DAILY"];
    const since = new Date(Math.max(pref.digestSentAt?.getTime() ?? 0, now.getTime() - window));
    const items = await digestItems(pref.user.id, since, now, appUrl);
    // Mark first so a mail failure cannot cause a burst of retries every run.
    await prisma.notificationPref.update({ where: { userId: pref.userId }, data: { digestSentAt: now } });
    if (!items.length) continue;
    const lines = items.slice(0, DIGEST_MAX_ITEMS).map((i) => `• ${i.sender} in ${i.conversation}: ${i.body}\n  ${i.url}`);
    const more = items.length > DIGEST_MAX_ITEMS ? `\n…and ${items.length - DIGEST_MAX_ITEMS} more.` : "";
    const subject = `${items.length} unread ${items.length === 1 ? "message" : "messages"} for you on ${appName}`;
    const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933;max-width:560px;margin:24px auto">
<h2 style="color:#0f766e">${escapeHtml(subject)}</h2><ul style="padding-left:18px">${items
      .slice(0, DIGEST_MAX_ITEMS)
      .map(
        (i) =>
          `<li style="margin-bottom:10px"><b>${escapeHtml(i.sender)}</b> in ${escapeHtml(i.conversation)}<br>${escapeHtml(i.body)}<br><a href="${escapeHtml(i.url)}">Open</a></li>`,
      )
      .join("")}</ul>${more ? `<p>${escapeHtml(more)}</p>` : ""}
<p style="font-size:12px;color:#61707d">Change how often you get this in Profile and preferences.</p></body></html>`;
    try {
      await send({
        to: pref.user.email,
        subject,
        text: `Hi ${pref.user.name},\n\n${lines.join("\n")}${more}\n\nChange how often you get this in Profile and preferences.`,
        html,
      });
      sent++;
    } catch (e) {
      console.error("[digest] could not send:", e instanceof Error ? e.message : e);
    }
  }
  return { sent };
}

/** Unread messages since `since` that mention me, or that were sent to me directly (DMs and groups). */
async function digestItems(userId: string, since: Date, now: Date, appUrl: string): Promise<DigestItem[]> {
  const memberships = await prisma.conversationMember.findMany({
    where: { userId, notifyLevel: { not: "NONE" }, conversation: { archivedAt: null } },
    include: {
      conversation: {
        select: {
          id: true,
          kind: true,
          name: true,
          workspace: { select: { slug: true } },
          members: { select: { user: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  const items: DigestItem[] = [];
  for (const m of memberships) {
    const c = m.conversation;
    const muted = m.mutedUntil !== null && m.mutedUntil > now;
    const directChat = c.kind === "DM" || c.kind === "GROUP";
    const rows = await prisma.message.findMany({
      where: {
        conversationId: c.id,
        parentId: null,
        kind: { in: ["TEXT", "POLL"] },
        deletedAt: null,
        senderId: { not: userId },
        seq: { gt: m.lastReadSeq },
        createdAt: { gt: since, lte: now },
        ...(directChat && !muted && m.notifyLevel !== "MENTIONS"
          ? {}
          : {
              mentions: {
                some: muted
                  ? { userId, kind: "USER" }
                  : {
                      OR: [
                        { userId },
                        ...(c.kind === "CHANNEL" ? [{ kind: { in: ["CHANNEL", "ALL"] as ("CHANNEL" | "ALL")[] } }] : []),
                      ],
                    },
              },
            }),
      },
      include: { sender: { select: { name: true } }, attachments: { select: { id: true } } },
      orderBy: { seq: "asc" },
      take: DIGEST_MAX_ITEMS,
    });
    const name =
      c.kind === "CHANNEL"
        ? `#${c.name ?? "channel"}`
        : c.kind === "DM"
          ? "a direct message"
          : `a group with ${c.members
              .filter((x) => x.user.id !== userId)
              .map((x) => x.user.name.split(" ")[0])
              .slice(0, 3)
              .join(", ")}`;
    for (const r of rows) {
      items.push({
        conversationId: c.id,
        conversation: name,
        sender: r.sender?.name ?? "Someone",
        body: preview(r.body, r.attachments.length),
        createdAt: r.createdAt,
        url: `${appUrl}/w/${c.workspace.slug}/c/${c.id}?msg=${r.id}`,
      });
    }
  }
  return items.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}
