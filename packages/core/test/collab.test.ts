import { prisma } from "@teamhub/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  appendNoteUpdate,
  closePoll,
  compactNote,
  createChannel,
  createNote,
  createPoll,
  createRecordingPublisher,
  createReminder,
  createTodo,
  deleteNote,
  deleteReminder,
  deleteTodo,
  getNoteState,
  getNoteVersion,
  listMessages,
  listNotes,
  listNoteVersions,
  listReminders,
  listTodos,
  nextOccurrence,
  noopPublisher,
  noteDocToJSON,
  noteJSONToText,
  NOTE_FRAGMENT,
  removeChannelMember,
  runDueReminders,
  saveNoteVersion,
  setRealtimePublisher,
  todoReportCsv,
  updateTodo,
  votePoll,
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
  const a = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const b = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const outsider = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const channel = await createChannel(ownerActor, {
    name: `ops-${cid().slice(0, 6)}`,
    visibility: "PRIVATE",
    memberIds: [a.userId, b.userId],
  });
  return { ws, owner: ownerActor, a, b, outsider, channel };
}

describe("polls", () => {
  it("records single-choice votes, hides voters in anonymous polls and stops at close", async () => {
    const { a, b, outsider, owner, channel } = await setup();
    const poll = await createPoll(a, channel.id, {
      clientMsgId: cid(),
      question: "Lunch?",
      options: ["Biryani", "Karahi", " "],
      anonymous: true,
    });
    expect(poll.kind).toBe("POLL");
    expect(poll.poll!.options.map((o) => o.text)).toEqual(["Biryani", "Karahi"]);
    const [biryani, karahi] = poll.poll!.options.map((o) => o.id);

    await expect(votePoll(b, poll.id, [biryani, karahi])).rejects.toMatchObject({ code: "INVALID" });
    const voted = await votePoll(b, poll.id, [karahi]);
    expect(voted.poll!.myVotes).toEqual([karahi]);
    expect(voted.poll!.options[1]!.votes).toBe(1);
    expect(voted.poll!.options[1]!.voterIds).toEqual([]); // anonymous
    // Broadcasts carry no viewer, so no one's choices leak.
    const pushed = rec.events.filter((e) => e.event === "message:updated").at(-1)!.payload as typeof voted;
    expect(pushed.poll!.myVotes).toBeNull();
    // Changing my mind replaces my vote.
    const changed = await votePoll(b, poll.id, [biryani]);
    expect(changed.poll!.options.map((o) => o.votes)).toEqual([1, 0]);
    expect(changed.poll!.voters).toBe(1);
    // The timeline shows each person their own choices.
    const page = await listMessages(b, channel.id);
    expect(page.messages.find((m) => m.id === poll.id)!.poll!.myVotes).toEqual([biryani]);

    await expect(votePoll(outsider, poll.id, [biryani])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(closePoll(b, poll.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const closed = await closePoll(a, poll.id);
    expect(closed.poll!.closedAt).not.toBeNull();
    await expect(votePoll(owner, poll.id, [karahi])).rejects.toMatchObject({ code: "INVALID" });
  });

  it("shows who voted in open polls and allows several choices", async () => {
    const { a, b, channel } = await setup();
    const poll = await createPoll(a, channel.id, {
      clientMsgId: cid(),
      question: "Days?",
      options: ["Mon", "Tue", "Wed"],
      multi: true,
    });
    const [mon, , wed] = poll.poll!.options.map((o) => o.id);
    const res = await votePoll(b, poll.id, [mon, wed]);
    expect(res.poll!.options.map((o) => o.voterIds)).toEqual([[b.userId], [], [b.userId]]);
    await expect(
      createPoll(a, channel.id, { clientMsgId: cid(), question: "Dupes", options: ["Yes", "yes"] }),
    ).rejects.toMatchObject({ code: "INVALID" });
  });
});

describe("to-dos", () => {
  it("shares channel to-dos with members only and lists mine", async () => {
    const { a, b, outsider, owner, channel } = await setup();
    const t = await createTodo(a, {
      conversationId: channel.id,
      title: "Call back 0300",
      assigneeId: b.userId,
      priority: "HIGH",
    });
    expect(rec.events.some((e) => e.target === `user:${b.userId}` && e.event === "notification")).toBe(true);
    await expect(createTodo(a, { conversationId: channel.id, title: "x", assigneeId: outsider.userId })).rejects.toMatchObject({
      code: "INVALID",
    });
    expect((await listTodos(b, { scope: "mine" })).map((x) => x.id)).toContain(t.id);
    await expect(listTodos(outsider, { scope: channel.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateTodo(outsider, t.id, { status: "DONE" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const done = await updateTodo(b, t.id, { status: "DONE" });
    expect(done.completedAt).not.toBeNull();
    expect((await updateTodo(b, t.id, { status: "TODO" })).completedAt).toBeNull();
    await expect(deleteTodo(b, t.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Removed from the channel: its to-dos disappear from "My to-dos".
    await removeChannelMember(owner, channel.id, b.userId);
    expect((await listTodos(b, { scope: "mine" })).map((x) => x.id)).not.toContain(t.id);
  });

  it("keeps personal to-dos private to their creator and assignee", async () => {
    const { a, b, outsider } = await setup();
    const t = await createTodo(a, {
      title: "Renew licence",
      assigneeId: b.userId,
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    await expect(updateTodo(outsider, t.id, { status: "DONE" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateTodo(b, t.id, { title: "Hijack" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateTodo(b, t.id, { status: "IN_PROGRESS" })).resolves.toMatchObject({ status: "IN_PROGRESS" });
    expect(rec.events.filter((e) => e.event === "todo:changed").every((e) => e.target !== `user:${outsider.userId}`)).toBe(true);
    const csv = await todoReportCsv(a, { scope: "mine" });
    expect(csv).toContain('"Renew licence","IN_PROGRESS","MEDIUM"');
    await deleteTodo(a, t.id);
    expect(await listTodos(a, { scope: "mine" })).toEqual([]);
  });

  it("neutralises spreadsheet formulas in the report", async () => {
    const { a } = await setup();
    await createTodo(a, { title: '=HYPERLINK("http://x")' });
    expect(await todoReportCsv(a, { scope: "mine" })).toContain(`"'=HYPERLINK(""http://x"")"`);
  });
});

function typeInto(doc: Y.Doc, text: string) {
  const frag = doc.getXmlFragment(NOTE_FRAGMENT);
  const p = new Y.XmlElement("paragraph");
  const t = new Y.XmlText();
  t.insert(0, text);
  t.format(0, 4, { bold: {} });
  p.insert(0, [t]);
  frag.insert(frag.length, [p]);
}

describe("notes", () => {
  it("stores collaborative edits, merges them and keeps versions", async () => {
    const { a, b, outsider, channel } = await setup();
    const note = await createNote(a, channel.id, { title: "Shift handover" });
    expect(rec.events.some((e) => e.event === "note:changed" && e.target === `conv:${channel.id}`)).toBe(true);

    // Two editors with their own copies, as in two browsers.
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Buffer.from((await getNoteState(b, note.id)).state, "base64"));
    const send = (doc: Y.Doc, actor: typeof a) => {
      doc.on("update", (u: Uint8Array) => void appendNoteUpdate(actor, note.id, Buffer.from(u).toString("base64")));
    };
    send(docA, a);
    send(docB, b);
    typeInto(docA, "Queue is long today");
    typeInto(docB, "Server restarted at 9");
    await new Promise((r) => setTimeout(r, 200));

    const merged = new Y.Doc();
    Y.applyUpdate(merged, Buffer.from((await getNoteState(a, note.id)).state, "base64"));
    const text = noteJSONToText(noteDocToJSON(merged));
    expect(text).toContain("Queue is long today");
    expect(text).toContain("Server restarted at 9");
    expect(noteDocToJSON(merged).content![0]!.content![0]).toMatchObject({ marks: [{ type: "bold" }] });

    await compactNote(note.id);
    expect(await prisma.noteUpdate.count({ where: { noteId: note.id } })).toBe(0);
    expect((await listNotes(b, channel.id))[0]!.preview).toContain("Server restarted");

    const v = await saveNoteVersion(b, note.id);
    expect((await listNoteVersions(a, note.id)).map((x) => x.id)).toContain(v.id);
    expect((await getNoteVersion(a, note.id, v.id)).text).toContain("Queue is long today");

    await expect(getNoteState(outsider, note.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(appendNoteUpdate(outsider, note.id, "AAA=")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(appendNoteUpdate(a, note.id, "not yjs at all")).rejects.toMatchObject({ code: "INVALID" });
    await expect(deleteNote(b, note.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await deleteNote(a, note.id);
    expect(await listNotes(a, channel.id)).toEqual([]);
  });

  it("skips a malformed stored edit instead of breaking the note", async () => {
    const { a, channel } = await setup();
    const note = await createNote(a, channel.id, { title: "Robust" });
    const doc = new Y.Doc();
    doc.on("update", (u: Uint8Array) => void appendNoteUpdate(a, note.id, Buffer.from(u).toString("base64")));
    typeInto(doc, "Still here");
    await new Promise((r) => setTimeout(r, 100));
    await prisma.noteUpdate.create({ data: { noteId: note.id, userId: a.userId, data: Buffer.from([0, 1, 2, 250, 251]) } });
    const merged = new Y.Doc();
    Y.applyUpdate(merged, Buffer.from((await getNoteState(a, note.id)).state, "base64"));
    expect(noteJSONToText(noteDocToJSON(merged))).toBe("Still here");
  });
});

describe("reminders", () => {
  it("repeats at the same local time across daylight-saving changes", () => {
    // New York: 2026-03-08 clocks go forward. 09:00 local stays 09:00.
    const first = new Date("2026-03-07T14:00:00Z"); // Sat 09:00 EST
    const next = nextOccurrence(first, "DAILY", "America/New_York", first)!;
    expect(next.toISOString()).toBe("2026-03-08T13:00:00.000Z"); // Sun 09:00 EDT
    // Weekdays skip the weekend: Friday → Monday.
    const fri = new Date("2026-12-11T04:00:00Z"); // Fri 09:00 Karachi
    expect(nextOccurrence(fri, "WEEKDAYS", "Asia/Karachi", fri)!.toISOString()).toBe("2026-12-14T04:00:00.000Z");
    // Monthly keeps the 31st where it exists.
    const jan31 = new Date("2027-01-31T04:00:00Z");
    const feb = nextOccurrence(jan31, "MONTHLY", "Asia/Karachi", jan31, 31)!;
    expect(feb.toISOString()).toBe("2027-02-28T04:00:00.000Z");
    expect(nextOccurrence(feb, "MONTHLY", "Asia/Karachi", feb, 31)!.toISOString()).toBe("2027-03-31T04:00:00.000Z");
    // Catching up after downtime skips to the next future time.
    expect(nextOccurrence(fri, "DAILY", "Asia/Karachi", new Date("2026-12-20T00:00:00Z"))!.toISOString()).toBe(
      "2026-12-20T04:00:00.000Z",
    );
    expect(nextOccurrence(fri, "NONE", "UTC", fri)).toBeNull();
  });

  it("delivers personal and channel reminders once, and reschedules recurring ones", async () => {
    const { a, b, channel } = await setup();
    const soon = new Date(Date.now() + 60_000).toISOString();
    const mine = await createReminder(a, { text: "Submit timesheet", at: soon });
    const daily = await createReminder(a, { text: "Stand-up", at: soon, repeat: "DAILY", conversationId: channel.id });
    await expect(createReminder(a, { text: "x", at: new Date(Date.now() - 3_600_000).toISOString() })).rejects.toMatchObject({
      code: "INVALID",
    });
    await expect(deleteReminder(b, mine.id)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const later = new Date(Date.now() + 120_000);
    rec.events.length = 0;
    expect(await runDueReminders({}, later)).toBeGreaterThanOrEqual(2);
    expect(await runDueReminders({}, later)).toBe(0); // never twice

    const posted = rec.events
      .filter((e) => e.event === "message:new")
      .map((e) => e.payload as { body: string; conversationId: string });
    expect(posted.find((m) => m.conversationId === channel.id)?.body).toBe("⏰ Reminder: Stand-up");
    const self = await prisma.conversation.findFirst({ where: { dmKey: `SELF:${a.userId}` } });
    expect(posted.find((m) => m.conversationId === self!.id)?.body).toBe("⏰ Reminder: Submit timesheet");
    expect(rec.events.some((e) => e.target === `user:${a.userId}` && e.event === "notification")).toBe(true);

    const list = await listReminders(a);
    expect(list.find((r) => r.id === mine.id)!.nextRunAt).toBeNull();
    expect(new Date(list.find((r) => r.id === daily.id)!.nextRunAt!).getTime()).toBeGreaterThan(later.getTime());
  });
});
