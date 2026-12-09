import { prisma } from "@teamhub/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addChannelMembers,
  adminListChannels,
  setChannelAdmin,
  createChannel,
  createRecordingPublisher,
  deleteMessage,
  editMessage,
  getConversationSummary,
  hideConversation,
  joinChannel,
  leaveConversation,
  listConversationMembers,
  listJoinableChannels,
  listMessages,
  listMyConversations,
  markDelivered,
  markRead,
  markUnread,
  noopPublisher,
  openDirectConversation,
  removeChannelMember,
  sendMessage,
  setChannelArchived,
  setRealtimePublisher,
  syncMessages,
  updateChannel,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

let rec: ReturnType<typeof createRecordingPublisher>;
beforeEach(() => {
  rec = createRecordingPublisher();
  setRealtimePublisher(rec.publisher);
});
afterEach(() => setRealtimePublisher(noopPublisher));

const cid = () => crypto.randomUUID();

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const a = await addMember(ws.id, ws.slug, "AGENT");
  const b = await addMember(ws.id, ws.slug, "AGENT");
  const lead = await addMember(ws.id, ws.slug, "TEAM_LEAD");
  return { ws, owner: ownerActor, a: a.actor, b: b.actor, lead: lead.actor };
}

describe("channels", () => {
  it("enforces who can create public, private and announcement channels", async () => {
    const { owner, a, lead } = await setup();
    await expect(createChannel(a, { name: "agents-public", visibility: "PUBLIC" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createChannel(a, { name: "agents-private", visibility: "PRIVATE" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(createChannel(lead, { name: "leads-private", visibility: "PRIVATE" })).resolves.toBeTruthy();
    await expect(createChannel(lead, { name: "news", isAnnouncement: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createChannel(owner, { name: "news", isAnnouncement: true })).resolves.toBeTruthy();
    await expect(createChannel(owner, { name: "NEWS" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("creates with members, a system message, and realtime room joins", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "sales-floor", purpose: "Shift chatter", memberIds: [a.userId] });
    const members = await listConversationMembers(owner, ch.id);
    expect(members.map((m) => [m.userId, m.role])).toEqual(
      expect.arrayContaining([
        [owner.userId, "ADMIN"],
        [a.userId, "MEMBER"],
      ]),
    );
    const { messages } = await listMessages(a, ch.id);
    expect(messages[0]).toMatchObject({ kind: "SYSTEM", seq: 1 });
    expect(rec.events.filter((e) => e.event === "join").map((e) => e.target)).toEqual(
      expect.arrayContaining([`user:${owner.userId}`, `user:${a.userId}`]),
    );
    // Non-members cannot see it at all.
    await expect(listMessages(b, ch.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getConversationSummary(b, ch.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("public channels can be browsed and joined; private ones cannot", async () => {
    const { owner, a } = await setup();
    const pub = await createChannel(owner, { name: "general", visibility: "PUBLIC" });
    const priv = await createChannel(owner, { name: "managers", visibility: "PRIVATE" });
    const joinable = await listJoinableChannels(a);
    expect(joinable.map((c) => c.id)).toContain(pub.id);
    expect(joinable.map((c) => c.id)).not.toContain(priv.id);
    await expect(joinChannel(a, priv.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await joinChannel(a, pub.id);
    expect((await listMyConversations(a)).map((c) => c.id)).toContain(pub.id);
  });

  it("only channel admins add people to private channels, rename, remove and archive", async () => {
    const { owner, a, b } = await setup();
    const priv = await createChannel(owner, { name: "qa", visibility: "PRIVATE", memberIds: [a.userId] });
    await expect(addChannelMembers(a, priv.id, [b.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateChannel(a, priv.id, { name: "qa2" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(removeChannelMember(a, priv.id, owner.userId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await addChannelMembers(owner, priv.id, [b.userId]);
    await updateChannel(owner, priv.id, { name: "quality", purpose: "Call audits" });
    expect((await getConversationSummary(b, priv.id)).name).toBe("quality");
    await removeChannelMember(owner, priv.id, b.userId);
    await expect(listMessages(b, priv.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(rec.events).toContainEqual({ target: `user:${b.userId}`, event: "leave", payload: priv.id });

    await setChannelArchived(owner, priv.id, true);
    await expect(sendMessage(a, { conversationId: priv.id, clientMsgId: cid(), body: "hi" })).rejects.toMatchObject({
      code: "INVALID",
    });
  });

  it("hands admin to the longest-standing member when the last admin leaves", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "handover", memberIds: [a.userId, b.userId] });
    await leaveConversation(owner, ch.id);
    const members = await listConversationMembers(a, ch.id);
    expect(members.filter((m) => m.role === "ADMIN")).toHaveLength(1);
  });

  it("announcement channels accept posts only from admins", async () => {
    const { owner, a } = await setup();
    const ch = await createChannel(owner, { name: "announcements", isAnnouncement: true, memberIds: [a.userId] });
    await expect(sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "me too" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      sendMessage(owner, { conversationId: ch.id, clientMsgId: cid(), body: "Shift starts 7pm" }),
    ).resolves.toBeTruthy();
  });
});

describe("direct messages", () => {
  it("reuses the same DM for the same people, in either direction", async () => {
    const { a, b } = await setup();
    const first = await openDirectConversation(a, [b.userId]);
    const second = await openDirectConversation(b, [a.userId]);
    expect(second.id).toBe(first.id);
    expect(first.kind).toBe("DM");
    const summary = await getConversationSummary(a, first.id);
    expect(summary.participants.map((p) => p.id)).toEqual([b.userId]);
  });

  it("creates group chats and a private 'message myself' chat", async () => {
    const { a, b, lead } = await setup();
    // Agents message one person at a time; team leads and above start group chats.
    await expect(openDirectConversation(a, [b.userId, lead.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    const group = await openDirectConversation(lead, [a.userId, b.userId]);
    expect(group.kind).toBe("GROUP");
    const self = await openDirectConversation(a, []);
    expect(self.kind).toBe("SELF");
    expect((await getConversationSummary(a, self.id)).name).toMatch(/\(you\)$/);
    await expect(getConversationSummary(b, self.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses people outside the workspace", async () => {
    const { a } = await setup();
    const other = await makeWorkspace();
    await expect(openDirectConversation(a, [other.owner.id])).rejects.toMatchObject({ code: "INVALID" });
  });

  it("guests can only message people they share a channel with", async () => {
    const { ws, owner, a, b } = await setup();
    const guest = (await addMember(ws.id, ws.slug, "GUEST")).actor;
    await expect(openDirectConversation(guest, [a.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await createChannel(owner, { name: "vendor", visibility: "PRIVATE", memberIds: [guest.userId, a.userId] });
    await expect(openDirectConversation(guest, [a.userId])).resolves.toBeTruthy();
    await expect(openDirectConversation(guest, [b.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(joinChannel(guest, (await createChannel(owner, { name: "open" })).id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("hidden DMs come back when a new message arrives", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "hello" });
    await hideConversation(b, dm.id);
    expect((await listMyConversations(b)).map((c) => c.id)).not.toContain(dm.id);
    await new Promise((r) => setTimeout(r, 5));
    await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "are you there?" });
    expect((await listMyConversations(b)).map((c) => c.id)).toContain(dm.id);
  });
});

describe("messages", () => {
  it("assigns increasing sequence numbers and is idempotent per clientMsgId", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const id = cid();
    const m1 = await sendMessage(a, { conversationId: dm.id, clientMsgId: id, body: "  first  " });
    const retry = await sendMessage(a, { conversationId: dm.id, clientMsgId: id, body: "first" });
    expect(retry.id).toBe(m1.id);
    expect(m1.body).toBe("first");
    const m2 = await sendMessage(b, { conversationId: dm.id, clientMsgId: cid(), body: "second" });
    expect(m2.seq).toBe(m1.seq + 1);
    const { messages } = await listMessages(a, dm.id);
    expect(messages.map((m) => m.body)).toEqual(["first", "second"]);
    expect(rec.events.filter((e) => e.event === "message:new" && e.target === `conv:${dm.id}`)).toHaveLength(2);
  });

  it("keeps sequence numbers unique under concurrent sends", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    const sent = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        sendMessage(i % 2 ? a : b, { conversationId: dm.id, clientMsgId: cid(), body: `m${i}` }),
      ),
    );
    expect(new Set(sent.map((m) => m.seq)).size).toBe(20);
    expect((await getConversationSummary(a, dm.id)).lastSeq).toBe(20);
  });

  it("rejects empty and oversized messages and non-members", async () => {
    const { a, b, lead } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    await expect(sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "   " })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "x".repeat(10_001) })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(sendMessage(lead, { conversationId: dm.id, clientMsgId: cid(), body: "hi" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("pages history backwards and syncs forwards", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    for (let i = 1; i <= 7; i++) await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: `m${i}` });
    const page1 = await listMessages(b, dm.id, { limit: 3 });
    expect(page1.messages.map((m) => m.body)).toEqual(["m5", "m6", "m7"]);
    expect(page1.hasMore).toBe(true);
    const page2 = await listMessages(b, dm.id, { limit: 3, beforeSeq: page1.messages[0]?.seq });
    expect(page2.messages.map((m) => m.body)).toEqual(["m2", "m3", "m4"]);
    const missed = await syncMessages(b, [{ id: dm.id, afterSeq: 5 }]);
    expect(missed.map((m) => m.body)).toEqual(["m6", "m7"]);
  });

  it("edits and deletes only own messages; moderators can delete with an audit entry", async () => {
    const { ws, owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "typo" });
    await expect(editMessage(b, m.id, { body: "hacked" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const edited = await editMessage(a, m.id, { body: "fixed" });
    expect(edited.body).toBe("fixed");
    expect(edited.editedAt).not.toBeNull();
    await expect(deleteMessage(b, m.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const deleted = await deleteMessage(owner, m.id);
    expect(deleted.deletedAt).not.toBeNull();
    expect(deleted.body).toBe("");
    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: ws.id, action: "message.deleted_by_moderator" } });
    expect(audit?.targetId).toBe(m.id);
  });

  it("tracks unread counts, delivered and read receipts, and mark unread", async () => {
    const { a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    for (let i = 0; i < 3; i++) await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: `m${i}` });
    expect((await getConversationSummary(b, dm.id)).unread).toBe(3);
    expect((await getConversationSummary(a, dm.id)).unread).toBe(0);

    await markDelivered(b, dm.id, 3);
    let me = (await listConversationMembers(a, dm.id)).find((m) => m.userId === b.userId);
    expect(me).toMatchObject({ lastDeliveredSeq: 3, lastReadSeq: 0 });

    await markRead(b, dm.id, 2);
    expect((await getConversationSummary(b, dm.id)).unread).toBe(1);
    // Receipts never move backwards and cannot pass the last message.
    expect(await markRead(b, dm.id, 1)).toBeNull();
    await markRead(b, dm.id, 999);
    me = (await listConversationMembers(a, dm.id)).find((m) => m.userId === b.userId);
    expect(me?.lastReadSeq).toBe(3);
    expect(rec.events.some((e) => e.event === "receipt:updated" && e.target === `conv:${dm.id}`)).toBe(true);

    await markUnread(b, dm.id, 2);
    expect((await getConversationSummary(b, dm.id)).unread).toBe(2);
  });
});

describe("unread totals", () => {
  it("sums unread messages per workspace for the switcher badges", async () => {
    const { ws, a, b } = await setup();
    const dm = await openDirectConversation(a, [b.userId]);
    await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "1" });
    await sendMessage(a, { conversationId: dm.id, clientMsgId: cid(), body: "2" });
    const { unreadTotalsForUser } = await import("../src/index");
    expect((await unreadTotalsForUser(b.userId))[ws.slug]).toBe(2);
    expect((await unreadTotalsForUser(a.userId))[ws.slug]).toBe(0);
  });
});

describe("channel administration", () => {
  it("only channel admins, or people allowed to, add members; private groups need a channel admin", async () => {
    const { owner, a, b, lead } = await setup();
    const pub = await createChannel(owner, { name: "floor", memberIds: [a.userId, lead.userId] });
    await expect(addChannelMembers(a, pub.id, [b.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await addChannelMembers(lead, pub.id, [b.userId]);
    expect((await listConversationMembers(owner, pub.id)).map((m) => m.userId)).toContain(b.userId);

    const priv = await createChannel(owner, { name: "qa-group", visibility: "PRIVATE", memberIds: [lead.userId, a.userId] });
    await expect(addChannelMembers(lead, priv.id, [b.userId])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await setChannelAdmin(owner, priv.id, lead.userId, true);
    await addChannelMembers(lead, priv.id, [b.userId]);
    // Group chats cannot grow; agents are told to start a new one.
    const dm = await openDirectConversation(lead, [a.userId, b.userId]);
    await expect(addChannelMembers(lead, dm.id, [owner.userId])).rejects.toMatchObject({ code: "INVALID" });
  });

  it("admins create and manage any channel or private group from outside, and it is audited", async () => {
    const { ws, owner, a, b, lead } = await setup();
    // A private group for a team, created without the admin joining it, with the team lead as its admin.
    await expect(
      createChannel(owner, { name: "night-team", visibility: "PRIVATE", memberIds: [a.userId], joinAsAdmin: false }),
    ).rejects.toMatchObject({ code: "INVALID" });
    const group = await createChannel(owner, {
      name: "night-team",
      visibility: "PRIVATE",
      memberIds: [a.userId],
      adminIds: [lead.userId],
      joinAsAdmin: false,
    });
    const members = await listConversationMembers(owner, group.id);
    expect(members.map((m) => [m.userId, m.role]).sort()).toEqual(
      [
        [a.userId, "MEMBER"],
        [lead.userId, "ADMIN"],
      ].sort(),
    );
    // Only people who manage every channel may skip joining.
    await expect(
      createChannel(lead, { name: "x-team", visibility: "PRIVATE", adminIds: [a.userId], joinAsAdmin: false }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // The owner is not a member, yet sees it in the console and manages its people.
    const listed = (await adminListChannels(owner)).find((c) => c.id === group.id)!;
    expect(listed).toMatchObject({ visibility: "PRIVATE", memberCount: 2, isMember: false, adminNames: [expect.any(String)] });
    await addChannelMembers(owner, group.id, [b.userId]);
    await setChannelAdmin(owner, group.id, b.userId, true);
    await removeChannelMember(owner, group.id, a.userId);
    await setChannelArchived(owner, group.id, true);
    // Still no messages for an outsider.
    await expect(listMessages(owner, group.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: ws.id, targetId: group.id } })).map((l) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "channel.created",
        "channel.members_added",
        "channel.admin_changed",
        "channel.member_removed",
        "channel.archived",
      ]),
    );

    // Others cannot list every channel, nor see members of a group they are not in.
    await expect(adminListChannels(lead)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listConversationMembers(a, group.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
