import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@teamhub/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createChannel,
  createRecordingPublisher,
  deleteMessage,
  discardUpload,
  editMessage,
  forwardMessage,
  getConversationSummary,
  HL_END,
  HL_START,
  listFavorites,
  listFiles,
  listMessages,
  listPinnedMessages,
  listThread,
  LocalDiskStorage,
  noopPublisher,
  openAttachment,
  openDirectConversation,
  type RichDoc,
  recordAttachmentResult,
  searchChannels,
  searchMessages,
  searchPeople,
  sendMessage,
  setFavorite,
  setFileJobQueue,
  setMessagePinned,
  setReaction,
  setRealtimePublisher,
  setStorage,
  syncMessages,
  unreadTotalsForUser,
  uploadAttachment,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

let rec: ReturnType<typeof createRecordingPublisher>;
const queued: string[] = [];
beforeEach(async () => {
  rec = createRecordingPublisher();
  setRealtimePublisher(rec.publisher);
  setStorage(new LocalDiskStorage(await mkdtemp(path.join(tmpdir(), "teamhub-files-"))));
  queued.length = 0;
  setFileJobQueue({ processAttachment: async (id) => void queued.push(id) });
  process.env.FILE_SCANNING = "clamav";
});
afterEach(() => {
  setRealtimePublisher(noopPublisher);
  setFileJobQueue(undefined);
  setStorage(null);
  delete process.env.MAX_UPLOAD_MB;
});

const cid = () => crypto.randomUUID();
const doc = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] }) as unknown as RichDoc;
const text = (t: string, marks?: unknown[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const mention = (id: string, label = id) => ({ type: "mention", attrs: { id, label } });

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const a = await addMember(ws.id, ws.slug, "AGENT");
  const b = await addMember(ws.id, ws.slug, "AGENT");
  const lead = await addMember(ws.id, ws.slug, "TEAM_LEAD");
  const outsider = await addMember(ws.id, ws.slug, "AGENT");
  return { ws, owner: ownerActor, a: a.actor, b: b.actor, lead: lead.actor, outsider: outsider.actor };
}

describe("rich text and mentions", () => {
  it("stores sanitized content, derives plain text, and records mentions of members only", async () => {
    const { owner, a, b, outsider } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const m = await sendMessage(a, {
      conversationId: ch.id,
      clientMsgId: cid(),
      content: doc(text("Hey ", [{ type: "bold" }]), mention(b.userId, "B"), text(" and "), mention(outsider.userId, "Out")),
    });
    expect(m.body).toBe("Hey @B and @Out");
    expect(m.content).not.toBeNull();
    expect(m.mentions).toEqual({ userIds: [b.userId], channel: false, all: false });

    // Plain documents are stored as text only.
    const plain = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: doc(text("just text")) });
    expect(plain.content).toBeNull();
    expect(plain.body).toBe("just text");

    await expect(
      sendMessage(a, {
        conversationId: ch.id,
        clientMsgId: cid(),
        content: { type: "doc", content: [{ type: "script" }] } as unknown as RichDoc,
      }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("limits @channel and @all by role, and counts mentions in unread", async () => {
    const { owner, a, b, lead } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId, lead.userId] });
    await expect(
      sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: doc(mention("channel")) }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      sendMessage(lead, { conversationId: ch.id, clientMsgId: cid(), content: doc(mention("all")) }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const m = await sendMessage(lead, {
      conversationId: ch.id,
      clientMsgId: cid(),
      content: doc(text("Huddle "), mention("channel")),
    });
    expect(m.mentions.channel).toBe(true);
    await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "ok" });
    const forB = await getConversationSummary(b, ch.id);
    expect(forB.unread).toBe(2);
    expect(forB.mentions).toBe(1);
  });

  it("re-derives mentions on edit and clears formatting when edited to plain text", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), content: doc(mention(b.userId, "B")) });
    const edited = await editMessage(a, m.id, { body: "never mind" });
    expect(edited.mentions.userIds).toEqual([]);
    expect(edited.content).toBeNull();
    expect(edited.editedAt).not.toBeNull();
  });
});

describe("threads and quotes", () => {
  it("keeps replies out of the main timeline and unread counts, and tracks reply counts", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const root = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "Who covers break?" });
    const before = (await getConversationSummary(b, ch.id)).unread;
    const r1 = await sendMessage(b, { conversationId: ch.id, clientMsgId: cid(), body: "Me", parentId: root.id });
    await sendMessage(owner, { conversationId: ch.id, clientMsgId: cid(), body: "Thanks", parentId: root.id });

    expect(r1.parentId).toBe(root.id);
    const thread = await listThread(a, root.id);
    expect(thread.root.replyCount).toBe(2);
    expect(thread.replies.map((r) => r.body)).toEqual(["Me", "Thanks"]);

    const main = await listMessages(a, ch.id);
    expect(main.messages.some((m) => m.parentId)).toBe(false);
    expect((await getConversationSummary(b, ch.id)).unread).toBe(before);
    expect((await getConversationSummary(a, ch.id)).unread).toBe(0);
    // Sync after reconnect includes replies so open threads catch up.
    expect((await syncMessages(a, [{ id: ch.id, afterSeq: root.seq }])).map((m) => m.body)).toEqual(["Me", "Thanks"]);
    // Root author, replier and owner follow the thread.
    expect(await prisma.threadSubscription.count({ where: { messageId: root.id } })).toBe(3);
    // Replies to replies go to the root; deleting a reply updates the count.
    await expect(sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "x", parentId: r1.id })).rejects.toMatchObject(
      {
        code: "INVALID",
      },
    );
    await deleteMessage(b, r1.id);
    expect((await listThread(a, root.id)).root.replyCount).toBe(1);
  });

  it("quotes only messages from the same conversation", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const other = await createChannel(owner, { name: "secret" });
    const secret = await sendMessage(owner, { conversationId: other.id, clientMsgId: cid(), body: "salaries" });
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "Original text" });
    const q = await sendMessage(b, { conversationId: ch.id, clientMsgId: cid(), body: "Agreed", quotedId: m.id });
    expect(q.quoted).toEqual({ id: m.id, senderId: a.userId, body: "Original text", deleted: false });
    await expect(
      sendMessage(owner, { conversationId: ch.id, clientMsgId: cid(), body: "leak", quotedId: secret.id }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("jumps to a message with a window around it", async () => {
    const { owner, a } = await setup();
    const dm = await openDirectConversation(owner, [a.userId]);
    const sent = [];
    for (let i = 1; i <= 30; i++)
      sent.push(await sendMessage(owner, { conversationId: dm.id, clientMsgId: cid(), body: `m${i}` }));
    const page = await listMessages(a, dm.id, { aroundId: sent[14]!.id, limit: 10 });
    expect(page.messages.map((m) => m.body)).toEqual(["m10", "m11", "m12", "m13", "m14", "m15", "m16", "m17", "m18", "m19"]);
    expect(page.hasMore).toBe(true);
    expect(page.hasNewer).toBe(true);
    const newer = await listMessages(a, dm.id, { afterSeq: page.messages.at(-1)!.seq, limit: 50 });
    expect(newer.messages[0]!.body).toBe("m20");
    expect(newer.hasNewer).toBe(false);
  });
});

describe("reactions, pins, favorites", () => {
  it("toggles reactions with emoji validation", async () => {
    const { owner, a, b, outsider } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "Target hit!" });
    await setReaction(a, m.id, "🎉", true);
    await setReaction(b, m.id, "🎉", true);
    let r = await setReaction(b, m.id, "👍🏽", true);
    expect(r.reactions).toEqual([
      { emoji: "🎉", userIds: [a.userId, b.userId] },
      { emoji: "👍🏽", userIds: [b.userId] },
    ]);
    r = await setReaction(b, m.id, "🎉", false);
    expect(r.reactions[0]).toEqual({ emoji: "🎉", userIds: [a.userId] });
    await expect(setReaction(a, m.id, "hello", true)).rejects.toMatchObject({ code: "INVALID" });
    await expect(setReaction(outsider, m.id, "🎉", true)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(rec.events.some((e) => e.event === "message:updated" && e.target === `conv:${ch.id}`)).toBe(true);
  });

  it("lets channel admins pin, anyone pin in DMs, and lists pins", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId] });
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "Script v2" });
    await expect(setMessagePinned(a, m.id, true)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await setMessagePinned(owner, m.id, true)).pinned?.byId).toBe(owner.userId);
    expect((await listPinnedMessages(a, ch.id)).map((x) => x.id)).toEqual([m.id]);
    const dm = await openDirectConversation(a, [b.userId]);
    const d = await sendMessage(b, { conversationId: dm.id, clientMsgId: cid(), body: "Address" });
    expect((await setMessagePinned(a, d.id, true)).pinned).not.toBeNull();
    // Deleting removes the pin.
    await deleteMessage(b, d.id);
    expect(await listPinnedMessages(a, dm.id)).toEqual([]);
  });

  it("keeps favorites private and drops them when access is lost", async () => {
    const { owner, a, b } = await setup();
    const ch = await createChannel(owner, { name: "floor", visibility: "PRIVATE", memberIds: [a.userId, b.userId] });
    const m = await sendMessage(owner, { conversationId: ch.id, clientMsgId: cid(), body: "Bonus rules" });
    await setFavorite(a, m.id, true);
    expect((await listFavorites(a)).map((f) => f.message.id)).toEqual([m.id]);
    expect(await listFavorites(b)).toEqual([]);
    await prisma.conversationMember.delete({ where: { conversationId_userId: { conversationId: ch.id, userId: a.userId } } });
    expect(await listFavorites(a)).toEqual([]);
  });
});

describe("forwarding", () => {
  it("forwards to conversations I belong to, idempotently, keeping the original sender", async () => {
    const { owner, a, b, outsider } = await setup();
    const src = await createChannel(owner, { name: "src", memberIds: [a.userId] });
    const m = await sendMessage(owner, {
      conversationId: src.id,
      clientMsgId: cid(),
      content: doc(text("Shift moved", [{ type: "bold" }])),
    });
    const dm = await openDirectConversation(a, [b.userId]);
    const other = await openDirectConversation(outsider, [owner.userId]);
    const key = cid();
    await expect(
      forwardMessage(a, { messageId: m.id, conversationIds: [dm.id, other.id], clientMsgId: key }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const [fwd] = await forwardMessage(a, { messageId: m.id, conversationIds: [dm.id], clientMsgId: key });
    expect(fwd!.forwardedFrom).toMatchObject({ senderId: owner.userId });
    expect(fwd!.content).toEqual(m.content);
    const again = await forwardMessage(a, { messageId: m.id, conversationIds: [dm.id], clientMsgId: key });
    expect(again[0]!.id).toBe(fwd!.id);
    // Outsiders still cannot read the source.
    await expect(
      forwardMessage(outsider, { messageId: m.id, conversationIds: [other.id], clientMsgId: cid() }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("search", () => {
  it("finds messages only in my conversations, with filters and highlighted snippets", async () => {
    const { owner, a, b } = await setup();
    const shared = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const priv = await createChannel(owner, { name: "mgmt", visibility: "PRIVATE" });
    await sendMessage(owner, { conversationId: shared.id, clientMsgId: cid(), body: "Medicare night shift starts at nine" });
    await sendMessage(b, { conversationId: shared.id, clientMsgId: cid(), body: "Solar campaign paused" });
    await sendMessage(owner, { conversationId: priv.id, clientMsgId: cid(), body: "Medicare bonus for leads" });
    await sendMessage(b, { conversationId: shared.id, clientMsgId: cid(), body: "nine o'clock it is", parentId: undefined });

    const forA = await searchMessages(a, { text: "medic" });
    expect(forA.hits.map((h) => h.message.body)).toEqual(["Medicare night shift starts at nine"]);
    expect(forA.hits[0]!.snippet).toContain(`${HL_START}medicare${HL_END}`.replace("medicare", "Medicare"));
    expect((await searchMessages(owner, { text: "medicare" })).hits).toHaveLength(2);
    expect((await searchMessages(a, { text: "nine", senderId: b.userId })).hits.map((h) => h.message.body)).toEqual([
      "nine o'clock it is",
    ]);
    expect((await searchMessages(a, { text: "nine", from: "2999-01-01" })).hits).toHaveLength(0);
    await expect(searchMessages(a, { text: "medicare", conversationId: priv.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Punctuation and SQL-looking input are harmless.
    expect((await searchMessages(a, { text: "'); drop table messages; --" })).hits).toEqual([]);
  });

  it("finds people and channels, never private channels I am not in", async () => {
    const { owner, a } = await setup();
    await createChannel(owner, { name: "quality-team", visibility: "PUBLIC" });
    await createChannel(owner, { name: "quality-secret", visibility: "PRIVATE" });
    expect((await searchChannels(a, "quality")).map((c) => c.name)).toEqual(["quality-team"]);
    expect((await searchChannels(owner, "quality")).map((c) => c.name)).toEqual(["quality-secret", "quality-team"]);
    expect((await searchPeople(a, "owner")).length).toBeGreaterThan(0);
  });
});

describe("files", () => {
  const upload = (
    actor: Parameters<typeof uploadAttachment>[0],
    conversationId: string,
    data = "hello",
    name = "notes.txt",
    mime = "text/plain",
  ) => uploadAttachment(actor, { conversationId, name, mime, body: Readable.from([Buffer.from(data)]) });

  it("uploads, attaches on send, and blocks access until scanned", async () => {
    const { owner, a, b, outsider } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId, b.userId] });
    const file = await upload(a, ch.id, "lead list", "../../etc/passwd\u0000.csv", "text/csv; charset=utf-8");
    expect(file).toMatchObject({ name: "passwd.csv", mime: "text/csv", size: 9, status: "PENDING", messageId: null });
    expect(queued).toEqual([file.id]);

    // Before sending, only the uploader knows about it.
    await expect(openAttachment(b, file.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(openAttachment(a, file.id)).rejects.toMatchObject({ code: "INVALID" }); // still scanning

    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), attachmentIds: [file.id] });
    expect(m.attachments.map((x) => x.id)).toEqual([file.id]);
    // The same upload cannot be sent twice, or by someone else.
    await expect(sendMessage(b, { conversationId: ch.id, clientMsgId: cid(), attachmentIds: [file.id] })).rejects.toMatchObject({
      code: "INVALID",
    });

    await recordAttachmentResult(file.id, { status: "CLEAN" });
    expect(rec.events.some((e) => e.event === "message:updated" && (e.payload as { id: string }).id === m.id)).toBe(true);
    const opened = await openAttachment(b, file.id);
    expect(opened).toMatchObject({ size: 9, mime: "application/octet-stream", inline: false, name: "passwd.csv" });
    let body = "";
    for await (const chunk of opened.body) body += chunk;
    expect(body).toBe("lead list");
    await expect(openAttachment(outsider, file.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Infected files are blocked.
    const bad = await upload(a, ch.id, "X5O!P%@AP", "virus.exe", "application/x-msdownload");
    await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), attachmentIds: [bad.id] });
    await recordAttachmentResult(bad.id, { status: "INFECTED" });
    await expect(openAttachment(b, bad.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("enforces size limits and posting rules, and lets me discard unsent uploads", async () => {
    const { owner, a } = await setup();
    const news = await createChannel(owner, { name: "news", isAnnouncement: true, memberIds: [a.userId] });
    await expect(upload(a, news.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const dm = await openDirectConversation(a, [owner.userId]);
    process.env.MAX_UPLOAD_MB = "0.00001"; // ~10 bytes
    await expect(upload(a, dm.id, "x".repeat(100))).rejects.toMatchObject({ code: "INVALID" });
    delete process.env.MAX_UPLOAD_MB;
    await expect(upload(a, dm.id, "")).rejects.toMatchObject({ code: "INVALID" });
    const f = await upload(a, dm.id);
    await expect(discardUpload(owner, f.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await discardUpload(a, f.id);
    expect(await prisma.attachment.count({ where: { id: f.id } })).toBe(0);
  });

  it("marks files SKIPPED when scanning is off, and lists files per conversation", async () => {
    process.env.FILE_SCANNING = "off";
    const { owner, a, outsider } = await setup();
    const ch = await createChannel(owner, { name: "floor", memberIds: [a.userId] });
    const f1 = await upload(a, ch.id, "a", "report.pdf", "application/pdf");
    const f2 = await upload(a, ch.id, "png-bytes", "photo.png", "image/png");
    expect(f1.status).toBe("SKIPPED");
    const m = await sendMessage(a, { conversationId: ch.id, clientMsgId: cid(), body: "files", attachmentIds: [f1.id, f2.id] });
    await setMessagePinned(owner, m.id, true);
    expect((await openAttachment(owner, f1.id)).inline).toBe(false);

    const all = await listFiles(owner, { conversationId: ch.id });
    expect(all.items.map((i) => i.attachment.name).sort()).toEqual(["photo.png", "report.pdf"]);
    expect((await listFiles(owner, { kind: "images" })).items.map((i) => i.attachment.name)).toEqual(["photo.png"]);
    expect((await listFiles(owner, { kind: "documents", q: "rep" })).items.map((i) => i.attachment.name)).toEqual(["report.pdf"]);
    expect((await listFiles(owner, { pinned: true })).items).toHaveLength(2);
    expect((await listFiles(outsider, {})).items).toEqual([]);
    await expect(listFiles(outsider, { conversationId: ch.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Images are shown inline only once the worker has confirmed them.
    await recordAttachmentResult(f2.id, { status: "SKIPPED", width: 10, height: 10, thumbKey: null });
    expect((await openAttachment(owner, f2.id)).inline).toBe(true);
  });

  it("counts workspace unread totals without thread replies", async () => {
    const { ws, owner, a } = await setup();
    const dm = await openDirectConversation(owner, [a.userId]);
    const root = await sendMessage(owner, { conversationId: dm.id, clientMsgId: cid(), body: "1" });
    await sendMessage(owner, { conversationId: dm.id, clientMsgId: cid(), body: "reply", parentId: root.id });
    expect((await unreadTotalsForUser(a.userId))[ws.slug]).toBe(1);
  });
});
