import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "@teamhub/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateBot,
  availableCommands,
  botConversations,
  botPostMessage,
  type BuiltinHandlers,
  createBot,
  createChannel,
  createIncomingWebhook,
  createRecordingPublisher,
  deleteBot,
  isPrivateAddress,
  listBots,
  planMessageDeliveries,
  postIncomingWebhook,
  postSigned,
  regenerateBotToken,
  runSlashCommand,
  saveSlashCommand,
  sendDelivery,
  sendMessage,
  setRealtimePublisher,
  updateBot,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

interface Hit {
  headers: IncomingMessage["headers"];
  body: string;
}
let server: Server;
let url = "";
const hits: Hit[] = [];
let reply: { status: number; body: string } = { status: 200, body: "{}" };

beforeAll(async () => {
  process.env.INTEGRATIONS_ALLOW_PRIVATE_URLS = "true";
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      hits.push({ headers: req.headers, body });
      res.writeHead(reply.status, { "Content-Type": "application/json" }).end(reply.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
afterAll(async () => {
  delete process.env.INTEGRATIONS_ALLOW_PRIVATE_URLS;
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  setRealtimePublisher(createRecordingPublisher().publisher);
  hits.length = 0;
  reply = { status: 200, body: "{}" };
});

const noBuiltins: BuiltinHandlers = {
  todo: async () => undefined,
  status: async () => undefined,
  mute: async () => undefined,
};

async function setup() {
  const { ws, ownerActor } = await makeWorkspace();
  const agent = await addMember(ws.id, ws.slug, "AGENT");
  const ch = await createChannel(ownerActor, { name: `ops-${Date.now().toString(36)}`, memberIds: [agent.user.id] });
  return { ws, owner: ownerActor, agent, ch };
}

describe("integrations", () => {
  it("only workspace admins manage bots; a bot is never a workspace member and joins only chosen channels", async () => {
    const { ws, owner, agent, ch } = await setup();
    await expect(createBot(agent.actor, { name: "Alerts" })).rejects.toThrow();
    const { bot, token } = await createBot(owner, { name: "Alerts", description: "Pager" });
    expect(token).toMatch(/^thb_/);
    expect(bot.tokenHint).toBe(token.slice(-4));
    await expect(createBot(owner, { name: "alerts" })).rejects.toThrow(/already exists/);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id, userId: bot.userId } })).toBe(0);

    const updated = await updateBot(owner, bot.id, { channelIds: [ch.id] });
    expect(updated.channels.map((c) => c.id)).toEqual([ch.id]);
    const sys = await prisma.message.findFirst({ where: { conversationId: ch.id, kind: "SYSTEM" }, orderBy: { seq: "desc" } });
    expect(sys?.body).toMatch(/Alerts bot was added/);

    // Another workspace's channel is refused.
    const other = await makeWorkspace();
    const foreign = await createChannel(other.ownerActor, { name: "elsewhere" });
    await expect(updateBot(owner, bot.id, { channelIds: [foreign.id] })).rejects.toThrow(/this workspace/);
    // Private channels need the admin to be in them.
    const admin = await addMember(ws.id, ws.slug, "ADMIN");
    const secret = await createChannel(owner, { name: `secret-${Date.now().toString(36)}`, visibility: "PRIVATE" });
    await expect(updateBot(admin.actor, bot.id, { channelIds: [ch.id, secret.id] })).rejects.toThrow(
      /private channels you are in/,
    );
    expect((await updateBot(owner, bot.id, { channelIds: [ch.id, secret.id] })).channels).toHaveLength(2);
    // Private URLs are refused unless allowed (here they are); non-http schemes always are.
    await expect(updateBot(owner, bot.id, { outgoingUrl: "ftp://example.com" })).rejects.toThrow(/https/);
  });

  it("bot API: token auth, lists its chats, posts only where it was added; regenerating revokes the old token", async () => {
    const { owner, ch } = await setup();
    const { bot, token } = await createBot(owner, { name: "Reporter" });
    await updateBot(owner, bot.id, { channelIds: [ch.id] });
    await expect(authenticateBot(null)).rejects.toThrow(/Bearer/);
    await expect(authenticateBot("Bearer thb_nope")).rejects.toThrow(/Invalid/);

    const s = await authenticateBot(`Bearer ${token}`);
    expect((await botConversations(s)).map((c) => c.id)).toEqual([ch.id]);
    const posted = await botPostMessage(s, ch.id, { text: "Daily report ready" });
    expect(posted.senderId).toBe(bot.userId);

    const dm = await createChannel(owner, { name: `private-${Date.now().toString(36)}` });
    await expect(botPostMessage(s, dm.id, { text: "hi" })).rejects.toThrow(/not found/i);

    await regenerateBotToken(owner, bot.id);
    await expect(authenticateBot(`Bearer ${token}`)).rejects.toThrow(/Invalid/);
    await updateBot(owner, bot.id, { active: false });
    const listed = await listBots(owner);
    expect(listed.find((b) => b.id === bot.id)?.active).toBe(false);
  });

  it("incoming webhooks post as the bot in their channel and stop working once deleted", async () => {
    const { owner, agent, ch } = await setup();
    const { bot } = await createBot(owner, { name: "CI" });
    const { hook, token } = await createIncomingWebhook(owner, bot.id, ch.id);
    expect(hook.conversationId).toBe(ch.id);
    const m = await postIncomingWebhook(token, { text: "Build 42 passed" });
    expect(m).toMatchObject({ conversationId: ch.id, senderId: bot.userId, body: "Build 42 passed" });
    await expect(postIncomingWebhook(token, {})).rejects.toThrow(/"text"/);
    await expect(postIncomingWebhook("thw_wrong", { text: "x" })).rejects.toThrow(/Unknown/);

    await deleteBot(owner, bot.id);
    await expect(postIncomingWebhook(token, { text: "again" })).rejects.toThrow(/Unknown/);
    // Its old messages stay.
    expect(await prisma.message.count({ where: { id: m.id } })).toBe(1);
    expect(await prisma.conversationMember.count({ where: { userId: bot.userId } })).toBe(0);
    void agent;
  });

  it("outgoing events are signed, skip the bot's own messages and record failures", async () => {
    const { owner, agent, ch } = await setup();
    const { bot } = await createBot(owner, { name: "Listener" });
    const configured = await updateBot(owner, bot.id, { channelIds: [ch.id], outgoingUrl: url, events: ["message.created"] });
    const m = await sendMessage(agent.actor, { conversationId: ch.id, clientMsgId: "client-msg-1", body: "Need a callback" });
    const [id] = await planMessageDeliveries(m.id);
    expect(id).toBeTruthy();
    expect(await sendDelivery(id!, false)).toBe("delivered");
    const hit = hits[0]!;
    const payload = JSON.parse(hit.body) as { type: string; message: { text: string; sender: { id: string } } };
    expect(payload).toMatchObject({
      type: "message.created",
      message: { text: "Need a callback", sender: { id: agent.user.id } },
    });
    const ts = hit.headers["x-teamhub-timestamp"] as string;
    const expected = createHmac("sha256", configured.signingSecret).update(`${ts}.${hit.body}`).digest("hex");
    expect(hit.headers["x-teamhub-signature"]).toBe(`v1=${expected}`);

    // The bot's own messages are not echoed back to it.
    const s = await authenticateBot(`Bearer ${(await regenerateBotToken(owner, bot.id)).token}`);
    const own = await botPostMessage(s, ch.id, { text: "ack" });
    expect(await planMessageDeliveries(own.id)).toEqual([]);

    reply = { status: 500, body: "boom" };
    const m2 = await sendMessage(agent.actor, { conversationId: ch.id, clientMsgId: "client-msg-2", body: "again" });
    const [id2] = await planMessageDeliveries(m2.id);
    await expect(sendDelivery(id2!, true)).rejects.toThrow(/500/);
    const d = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: id2! } });
    expect(d).toMatchObject({ status: "FAILED", attempts: 1, statusCode: 500 });
  });

  it("slash commands: built-ins, a custom command answered by the bot, and unknown ones", async () => {
    const { owner, agent, ch } = await setup();
    const calls: string[] = [];
    const builtins: BuiltinHandlers = {
      ...noBuiltins,
      todo: async (_a, _c, title) => calls.push(`todo:${title}`),
    };
    const todo = await runSlashCommand(agent.actor, { conversationId: ch.id, text: "/todo Call back Mr. Khan" }, builtins);
    expect(todo.ephemeral).toMatch(/Added a to-do/);
    expect(calls).toEqual(["todo:Call back Mr. Khan"]);
    await expect(runSlashCommand(agent.actor, { conversationId: ch.id, text: "/nope" }, noBuiltins)).rejects.toThrow(/no \/nope/);

    const { bot } = await createBot(owner, { name: "Tickets" });
    await updateBot(owner, bot.id, { outgoingUrl: url, channelIds: [ch.id] });
    await expect(saveSlashCommand(owner, bot.id, { command: "/todo" })).rejects.toThrow(/built in/);
    await saveSlashCommand(owner, bot.id, { command: "/ticket", description: "Open a ticket", usage: "<problem>" });
    expect((await availableCommands(agent.actor)).map((c) => c.command)).toContain("ticket");

    reply = { status: 200, body: JSON.stringify({ text: "Ticket T-7 opened" }) };
    const r1 = await runSlashCommand(agent.actor, { conversationId: ch.id, text: "/ticket headset broken" }, noBuiltins);
    expect(r1).toEqual({ ephemeral: "Ticket T-7 opened", messageId: null });
    expect(JSON.parse(hits[0]!.body)).toMatchObject({ type: "command", command: "/ticket", text: "headset broken" });

    reply = { status: 200, body: JSON.stringify({ text: "Ticket T-8 opened for everyone", visibility: "channel" }) };
    const r2 = await runSlashCommand(agent.actor, { conversationId: ch.id, text: "/ticket again" }, noBuiltins);
    expect(r2.ephemeral).toBeNull();
    const posted = await prisma.message.findUniqueOrThrow({ where: { id: r2.messageId! } });
    expect(posted.senderId).toBe(bot.userId);

    reply = { status: 503, body: "" };
    await expect(runSlashCommand(agent.actor, { conversationId: ch.id, text: "/ticket x" }, noBuiltins)).rejects.toThrow(/503/);
  });

  it("refuses private network addresses unless allowed", async () => {
    expect(isPrivateAddress("10.1.2.3")).toBe(true);
    expect(isPrivateAddress("169.254.169.254")).toBe(true);
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("::ffff:192.168.1.1")).toBe(true);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    process.env.INTEGRATIONS_ALLOW_PRIVATE_URLS = "false";
    try {
      await expect(postSigned(url, "s", {}, 1000)).rejects.toThrow(/https/);
      await expect(postSigned("https://127.0.0.1/x", "s", {}, 1000)).rejects.toThrow(/private network/);
      await expect(postSigned("https://localhost/x", "s", {}, 1000)).rejects.toThrow(/private network/);
    } finally {
      process.env.INTEGRATIONS_ALLOW_PRIVATE_URLS = "true";
    }
  });
});
