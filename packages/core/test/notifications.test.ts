import { prisma } from "@teamhub/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createChannel,
  createRecordingPublisher,
  deliverMessageNotifications,
  getConversationSummary,
  isDndActive,
  listMembers,
  type Mail,
  noopPublisher,
  openDirectConversation,
  planMessageNotifications,
  type RichDoc,
  runEmailDigests,
  savePushSubscription,
  sendMessage,
  setConversationNotify,
  setCustomStatus,
  setNotifyQueue,
  setRealtimePublisher,
  unreadTotalsForUser,
  getNotificationPrefs,
  updateNotificationPrefs,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

let rec: ReturnType<typeof createRecordingPublisher>;
const queued: string[] = [];
beforeEach(() => {
  rec = createRecordingPublisher();
  setRealtimePublisher(rec.publisher);
  queued.length = 0;
  setNotifyQueue({ messageCreated: async (id) => void queued.push(id) });
});
afterEach(() => {
  setRealtimePublisher(noopPublisher);
  setNotifyQueue(undefined);
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
});

const cid = () => crypto.randomUUID();
const withMention = (id: string, label: string, text = "please check") =>
  ({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "mention", attrs: { id, label } },
          { type: "text", text: ` ${text}` },
        ],
      },
    ],
  }) as unknown as RichDoc;

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const a = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const b = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const lead = (await addMember(ws.id, ws.slug, "TEAM_LEAD")).actor;
  return { ws, owner: ownerActor, a, b, lead };
}

const recipients = async (messageId: string, now?: Date) =>
  (await planMessageNotifications(messageId, now)).map((p) => `${p.userId}:${p.notification.kind}`).sort();

describe("Do Not Disturb", () => {
  const prefs = { dndEnabled: true, dndStart: "22:00", dndEnd: "07:00", dndDays: [5], dndUntil: null };
  // 2026-12-11 is a Friday.
  it("follows an overnight schedule in the user's timezone, belonging to the day it starts", () => {
    expect(isDndActive(prefs, "UTC", new Date("2026-12-11T23:00:00Z"))).toBe(true); // Fri 23:00
    expect(isDndActive(prefs, "UTC", new Date("2026-12-12T06:59:00Z"))).toBe(true); // Sat 06:59, Friday's night
    expect(isDndActive(prefs, "UTC", new Date("2026-12-12T07:00:00Z"))).toBe(false);
    expect(isDndActive(prefs, "UTC", new Date("2026-12-12T23:00:00Z"))).toBe(false); // Saturday is not listed
    expect(isDndActive(prefs, "UTC", new Date("2026-12-11T06:00:00Z"))).toBe(false); // Thursday's night
    // Karachi is UTC+5: 17:30 UTC Friday is 22:30 there.
    expect(isDndActive(prefs, "Asia/Karachi", new Date("2026-12-11T17:30:00Z"))).toBe(true);
    expect(isDndActive(prefs, "UTC", new Date("2026-12-11T17:30:00Z"))).toBe(false);
  });

  it("supports same-day windows and a manual pause", () => {
    const day = { dndEnabled: true, dndStart: "13:00", dndEnd: "14:00", dndDays: [0, 1, 2, 3, 4, 5, 6], dndUntil: null };
    expect(isDndActive(day, "UTC", new Date("2026-12-11T13:30:00Z"))).toBe(true);
    expect(isDndActive(day, "UTC", new Date("2026-12-11T14:00:00Z"))).toBe(false);
    const paused = { ...day, dndEnabled: false, dndUntil: "2026-12-11T15:00:00Z" };
    expect(isDndActive(paused, "UTC", new Date("2026-12-11T14:59:00Z"))).toBe(true);
    expect(isDndActive(paused, "UTC", new Date("2026-12-11T15:00:00Z"))).toBe(false);
  });
});

describe("who gets notified", () => {
  it("DMs notify every message; channels only mentions by default; senders never", async () => {
    const { owner, a, b, lead } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const m1 = await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "hi" });
    expect(queued).toContain(m1.id);
    expect(await recipients(m1.id)).toEqual([`${b.userId}:direct`]);

    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId, lead.userId] });
    const plain = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "shift update" });
    expect(await recipients(plain.id)).toEqual([]);
    const mention = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: withMention(b.userId, "B") });
    expect(await recipients(mention.id)).toEqual([`${b.userId}:mention`]);
    const all = await sendMessage(lead, {
      conversationId: ch.id,
      clientMsgId: cid(),
      content: withMention("channel", "channel", "huddle now"),
    });
    expect(await recipients(all.id)).toEqual([`${a.userId}:mention`, `${b.userId}:mention`, `${owner.userId}:mention`].sort());

    // Opting in to every message in the channel.
    await setConversationNotify(b, ch.id, { level: "ALL" });
    const again = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "another update" });
    expect(await recipients(again.id)).toEqual([`${b.userId}:message`]);
  });

  it("mute lets only direct mentions through; NONE silences everything; DND silences everything", async () => {
    const { owner, a, b, lead } = await setup();
    const ch = await createChannel(owner, { name: "ops", memberIds: [a.userId, b.userId, lead.userId] });
    await setConversationNotify(b, ch.id, { level: "ALL", mutedUntil: new Date(Date.now() + 3_600_000).toISOString() });
    const plain = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "fyi" });
    expect(await recipients(plain.id)).toEqual([]);
    const group = await sendMessage(lead, {
      conversationId: ch.id,
      clientMsgId: cid(),
      content: withMention("channel", "channel"),
    });
    expect((await recipients(group.id)).filter((r) => r.startsWith(b.userId))).toEqual([]);
    const direct = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: withMention(b.userId, "B") });
    expect(await recipients(direct.id)).toEqual([`${b.userId}:mention`]);

    // Muted chats leave the workspace badge.
    const totals = await unreadTotalsForUser(b.userId);
    const summary = await getConversationSummary(b, ch.id);
    expect(summary.mutedUntil).not.toBeNull();
    expect(summary.unread).toBeGreaterThan(0);
    expect(Object.values(totals).reduce((x, y) => x + y, 0)).toBe(0);

    await setConversationNotify(b, ch.id, { level: "NONE", mutedUntil: null });
    const direct2 = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: withMention(b.userId, "B") });
    expect(await recipients(direct2.id)).toEqual([]);

    const dm = await openDirectConversation(a, [lead.userId]);
    await updateNotificationPrefs(lead, { dndUntil: new Date(Date.now() + 3_600_000).toISOString() });
    const quiet = await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "are you there" });
    expect(await recipients(quiet.id)).toEqual([]);
  });

  it("thread replies reach the thread's followers, not the whole chat", async () => {
    const { owner, a, b, lead } = await setup();
    const ch = await createChannel(owner, { name: "qa", memberIds: [a.userId, b.userId, lead.userId] });
    await setConversationNotify(lead, ch.id, { level: "ALL" });
    const root = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "question" });
    const reply = await sendMessage(b, { conversationId: ch.id, clientMsgId: cid(), body: "answer", parentId: root.id });
    // a wrote the root (follower); b replied; lead hears about the root but not the thread.
    expect(await recipients(reply.id)).toEqual([`${a.userId}:thread`]);
    const n = (await planMessageNotifications(reply.id))[0]!.notification;
    expect(n.url).toContain(`thread=${root.id}`);
    expect(n.title).toMatch(/replied in a thread in #qa/);
  });

  it("delivers in-app to everyone and Web Push only to people with no device online", async () => {
    const { a, b, lead, owner } = await setup();
    process.env.VAPID_PUBLIC_KEY = "pub";
    process.env.VAPID_PRIVATE_KEY = "priv";
    const ch = await createChannel(owner, { name: "push", memberIds: [a.userId, b.userId, lead.userId] });
    await savePushSubscription(b.userId, { endpoint: "https://push.example/b", keys: { p256dh: "k", auth: "a" } }, "test");
    await savePushSubscription(lead.userId, { endpoint: "https://push.example/lead", keys: { p256dh: "k", auth: "a" } }, null);
    await expect(
      savePushSubscription(b.userId, { endpoint: "http://insecure.example", keys: { p256dh: "k", auth: "a" } }, null),
    ).rejects.toThrow();
    const m = await sendMessage(owner, { conversationId: ch.id, clientMsgId: cid(), content: withMention("channel", "channel") });
    const pushedTo: string[] = [];
    const result = await deliverMessageNotifications(m.id, {
      isOnline: async () => new Set([lead.userId]),
      push: async (t) => {
        pushedTo.push(t.endpoint);
        return t.endpoint.endsWith("/b") ? "gone" : "ok";
      },
    });
    expect(result.notified).toBe(3);
    expect(pushedTo).toEqual(["https://push.example/b"]);
    expect(
      rec.events
        .filter((e) => e.event === "notification")
        .map((e) => e.target)
        .sort(),
    ).toEqual([`user:${a.userId}`, `user:${b.userId}`, `user:${lead.userId}`].sort());
    // The browser unsubscribed: the subscription is gone.
    expect(await prisma.pushSubscription.count({ where: { userId: b.userId } })).toBe(0);
  });
});

describe("preferences and status", () => {
  it("keeps both of two first-time preference saves made at once", async () => {
    const { b } = await setup();
    await Promise.all([updateNotificationPrefs(b, { sound: "pop" }), updateNotificationPrefs(b, { emailDigest: "DAILY" })]);
    expect(await getNotificationPrefs(b.userId)).toMatchObject({ sound: "pop", emailDigest: "DAILY" });
  });

  it("validates preferences, keeps watched coworkers to the workspace, and syncs devices", async () => {
    const { a, b } = await setup();
    const other = await makeWorkspace();
    const prefs = await updateNotificationPrefs(a, {
      sound: "pop",
      emailDigest: "HOURLY",
      watchUserIds: [b.userId, other.owner.id, a.userId],
      dndDays: [1, 1, 5],
    });
    expect(prefs).toMatchObject({ sound: "pop", emailDigest: "HOURLY", watchUserIds: [b.userId], dndDays: [1, 5] });
    expect(rec.events.some((e) => e.target === `user:${a.userId}` && e.event === "prefs:changed")).toBe(true);
    await expect(updateNotificationPrefs(a, { sound: "airhorn" })).rejects.toThrow();
    await expect(updateNotificationPrefs(a, { dndStart: "25:00" })).rejects.toThrow(/HH:MM/);
    await expect(updateNotificationPrefs(a, { unknown: true })).rejects.toThrow();
  });

  it("sets, broadcasts, expires and clears a custom status", async () => {
    const { ws, a, owner } = await setup();
    const status = await setCustomStatus(a, {
      emoji: "🍽️",
      text: "Lunch",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(status).toMatchObject({ emoji: "🍽️", text: "Lunch" });
    expect(rec.events).toContainEqual(expect.objectContaining({ target: `ws:${ws.id}`, event: "status:changed" }));
    const members = await listMembers(owner);
    expect(members.find((m) => m.userId === a.userId)?.customStatus?.text).toBe("Lunch");
    await expect(setCustomStatus(a, { emoji: "x", text: null, expiresAt: null })).rejects.toThrow(/emoji/);
    await expect(setCustomStatus(a, { emoji: null, text: "Old", expiresAt: "2000-01-01T00:00:00Z" })).rejects.toThrow(/future/);

    await prisma.user.update({ where: { id: a.userId }, data: { statusExpiresAt: new Date(Date.now() - 1000) } });
    expect((await listMembers(owner)).find((m) => m.userId === a.userId)?.customStatus).toBeNull();
    expect(await setCustomStatus(a, null)).toBeNull();
  });
});

describe("email digest", () => {
  it("emails unread mentions and direct messages once per period, and nothing when all is read", async () => {
    const { owner, a, b, lead } = await setup();
    await updateNotificationPrefs(b, { emailDigest: "HOURLY" });
    const dm = await openDirectConversation(a, [b.userId]);
    await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "Can you cover my break?" });
    const ch = await createChannel(owner, { name: "digest", memberIds: [a.userId, b.userId, lead.userId] });
    await sendMessage(lead, { conversationId: ch.id, clientMsgId: cid(), body: "not for b" });
    await sendMessage(lead, {
      conversationId: ch.id,
      clientMsgId: cid(),
      content: withMention(b.userId, "B", "QA results are in"),
    });

    const mails: Mail[] = [];
    const send = async (m: Mail) => void mails.push(m);
    const now = new Date(Date.now() + 1000);
    expect((await runEmailDigests(send, { now, appUrl: "https://chat.test" })).sent).toBeGreaterThanOrEqual(1);
    const bEmail = (await prisma.user.findUniqueOrThrow({ where: { id: b.userId } })).email;
    const mine = mails.filter((m) => m.to === bEmail);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toMatch(/^2 unread messages/);
    expect(mine[0]!.text).toContain("Can you cover my break?");
    expect(mine[0]!.text).toContain("QA results are in");
    expect(mine[0]!.text).not.toContain("not for b");
    expect(mine[0]!.text).toContain("https://chat.test/w/");

    // Not due again within the hour.
    mails.length = 0;
    await runEmailDigests(send, { now: new Date(now.getTime() + 30 * 60_000) });
    expect(mails.filter((m) => m.to === mine[0]!.to)).toHaveLength(0);
  });
});
