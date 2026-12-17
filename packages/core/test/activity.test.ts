import { prisma } from "@teamhub/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closePoll,
  createChannel,
  createNote,
  createPoll,
  createRecordingPublisher,
  createReminder,
  createTodo,
  getConversationSummary,
  listMessages,
  noopPublisher,
  openDirectConversation,
  type RichDoc,
  sendMessage,
  setChannelAdmin,
  setConversationAppearance,
  setMessagePinned,
  setRealtimePublisher,
  updateTodo,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

let rec: ReturnType<typeof createRecordingPublisher>;
beforeEach(() => {
  rec = createRecordingPublisher();
  setRealtimePublisher(rec.publisher);
});
afterEach(() => setRealtimePublisher(noopPublisher));

const cid = () => crypto.randomUUID();
const doc = (s: string) =>
  ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: s }] }] }) as unknown as RichDoc;

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const a = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const b = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const c = (await addMember(ws.id, ws.slug, "AGENT")).actor;
  const channel = await createChannel(ownerActor, {
    name: `ops-${cid().slice(0, 6)}`,
    visibility: "PRIVATE",
    memberIds: [a.userId, b.userId, c.userId],
  });
  return { owner: ownerActor, a, b, c, channel };
}

async function stamps(actor: Parameters<typeof listMessages>[0], conversationId: string) {
  const page = await listMessages(actor, conversationId);
  return page.messages
    .filter((m) => m.kind === "SYSTEM")
    .map((m) => ({ body: m.body, type: ((m.meta ?? {}) as { type?: string }).type }));
}

describe("channel and group icon and colour", () => {
  it("channel admins set them; members and DMs cannot; each change is stamped", async () => {
    const { owner, a, b, c, channel } = await setup();
    await expect(setConversationAppearance(a, channel.id, { icon: "headset" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Only the listed business icons: no emoji, no made-up names.
    await expect(setConversationAppearance(owner, channel.id, { icon: "🚀" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(setConversationAppearance(owner, channel.id, { icon: "unicorn" })).rejects.toMatchObject({ code: "INVALID" });
    await expect(setConversationAppearance(owner, channel.id, { color: "beige" })).rejects.toMatchObject({ code: "INVALID" });
    await setConversationAppearance(owner, channel.id, { icon: "headset", color: "violet" });
    const s = await getConversationSummary(a, channel.id);
    expect(s).toMatchObject({ icon: "headset", color: "violet" });
    const list = await stamps(b, channel.id);
    expect(list.slice(-2)).toEqual([
      { body: expect.stringMatching(/set the channel icon to Headset\.$/), type: "icon" },
      { body: expect.stringMatching(/changed the channel colour to violet\.$/), type: "color" },
    ]);
    // Unchanged values add no stamp; clearing does.
    await setConversationAppearance(owner, channel.id, { icon: "headset" });
    await setConversationAppearance(owner, channel.id, { icon: null });
    expect((await stamps(b, channel.id)).slice(-1)[0]).toMatchObject({
      type: "icon",
      body: expect.stringMatching(/removed the channel icon/),
    });
    expect((await getConversationSummary(a, channel.id)).icon).toBeNull();

    // Anyone in a group chat can style it; DMs have no icon.
    const group = await openDirectConversation(owner, [b.userId, c.userId]);
    await setConversationAppearance(c, group.id, { icon: "laptop", color: "green" });
    expect(await getConversationSummary(b, group.id)).toMatchObject({ icon: "laptop", color: "green" });
    const dm = await openDirectConversation(a, [b.userId]);
    await expect(setConversationAppearance(a, dm.id, { icon: "briefcase" })).rejects.toMatchObject({ code: "INVALID" });
    // Stamps never count as unread.
    expect((await getConversationSummary(b, channel.id)).unread).toBe(0);
  });
});

describe("activity stamps", () => {
  it("stamps pins, to-dos, notes, polls, reminders and admin changes with who did it", async () => {
    const { owner, a, b, c, channel } = await setup();
    const msg = await sendMessage(a, { conversationId: channel.id, clientMsgId: cid(), content: doc("Quarterly numbers") });
    await setMessagePinned(owner, msg.id, true);
    await setMessagePinned(owner, msg.id, true); // already pinned: no second stamp
    await setMessagePinned(owner, msg.id, false);

    const todo = await createTodo(a, { conversationId: channel.id, title: "Call the bank" });
    await updateTodo(b, todo.id, { status: "DONE" });
    await createTodo(a, { title: "Personal errand" }); // personal: never stamped

    await createNote(b, channel.id, { title: "Shift handover" });
    const poll = await createPoll(a, channel.id, { clientMsgId: cid(), question: "Lunch?", options: ["Yes", "No"] });
    await closePoll(a, poll.id);

    const at = new Date(Date.now() + 3_600_000).toISOString();
    await createReminder(b, { text: "Chase the secret client", at, messageId: msg.id });
    await setChannelAdmin(owner, channel.id, a.userId, true);

    const names = Object.fromEntries(
      (await prisma.user.findMany({ where: { id: { in: [owner.userId, a.userId, b.userId] } } })).map((u) => [u.id, u.name]),
    );
    const list = await stamps(a, channel.id);
    const after = list.slice(list.findIndex((s) => s.type === "pinned"));
    expect(after).toEqual([
      { type: "pinned", body: `${names[owner.userId]} pinned a message.` },
      { type: "unpinned", body: `${names[owner.userId]} unpinned a message.` },
      { type: "todo_added", body: `${names[a.userId]} added a to-do: Call the bank` },
      { type: "todo_done", body: `${names[b.userId]} completed the to-do: Call the bank` },
      { type: "note_created", body: `${names[b.userId]} created a note: Shift handover` },
      { type: "poll_closed", body: `${names[a.userId]} closed the poll.` },
      { type: "reminder_set", body: `${names[b.userId]} set a reminder.` },
      { type: "admin_added", body: `${names[owner.userId]} made ${names[a.userId]} a channel admin.` },
    ]);
    // The reminder stamp carries when it is due, never what it says.
    const page = await listMessages(a, channel.id);
    const r = page.messages.find((m) => ((m.meta ?? {}) as { type?: string }).type === "reminder_set")!;
    expect(r.meta).toMatchObject({ at, messageId: msg.id });
    expect(JSON.stringify(r)).not.toContain("secret client");
    // Stamps reach everyone live and are not unread for anyone.
    expect(rec.events.some((e) => e.event === "message:new" && (e.payload as { kind?: string }).kind === "SYSTEM")).toBe(true);
    // c did nothing here: a's message and poll are unread, the eight stamps are not.
    expect((await getConversationSummary(c, channel.id)).unread).toBe(2);
  });
});
