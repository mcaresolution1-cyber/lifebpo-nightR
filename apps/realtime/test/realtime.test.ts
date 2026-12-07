import type { AddressInfo } from "node:net";
import {
  type ClientToServerEvents,
  createChannel,
  createWorkspace,
  loadActor,
  type MessageDTO,
  openDirectConversation,
  type ServerToClientEvents,
  setMemberActive,
} from "@teamhub/core";
import { prisma, type Role } from "@teamhub/db";
import { createEmitterPublisher } from "@teamhub/realtime-bus";
import { Redis } from "ioredis";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sessionTokenFromCookie } from "../src/auth";
import { createRealtimeServer } from "../src/server";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
const REDIS_URL = process.env.REDIS_URL as string;

let server: Awaited<ReturnType<typeof createRealtimeServer>>;
let url: string;
const clients: Client[] = [];

beforeAll(async () => {
  await new Redis(REDIS_URL).flushdb();
  server = await createRealtimeServer({ redisUrl: REDIS_URL, allowedOrigins: ["http://localhost"], offlineGraceMs: 50 });
  await new Promise<void>((r) => server.httpServer.listen(0, r));
  url = `http://localhost:${(server.httpServer.address() as AddressInfo).port}`;
});
afterEach(() => {
  for (const c of clients.splice(0)) c.disconnect();
});
afterAll(async () => {
  await server.close();
  server.httpServer.close();
});

async function makeUser(name: string) {
  const id = crypto.randomUUID();
  const user = await prisma.user.create({ data: { id, name, email: `${id.slice(0, 8)}@acme.test` } });
  const token = crypto.randomUUID().replace(/-/g, "");
  await prisma.session.create({
    data: { id: crypto.randomUUID(), token, userId: id, expiresAt: new Date(Date.now() + 3_600_000) },
  });
  return { user, cookie: `better-auth.session_token=${encodeURIComponent(`${token}.signature`)}`, token };
}

async function workspace() {
  const owner = await makeUser("Owner");
  const slug = `rt-${crypto.randomUUID().slice(0, 8)}`;
  await createWorkspace(owner.user.id, { name: "RT", slug }, { bootstrap: true });
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { slug } });
  const add = async (name: string, role: Role = "AGENT") => {
    const u = await makeUser(name);
    await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.user.id, role } });
    return { ...u, actor: await loadActor(u.user.id, slug) };
  };
  return { ws, slug, owner: { ...owner, actor: await loadActor(owner.user.id, slug) }, add };
}

function client(cookie?: string): Promise<Client> {
  const c: Client = connect(url, {
    transports: ["websocket"],
    extraHeaders: cookie ? { cookie } : {},
    reconnection: false,
    forceNew: true,
  });
  clients.push(c);
  return new Promise((resolve, reject) => {
    c.on("ready", () => resolve(c));
    c.on("connect_error", reject);
  });
}

function next<E extends keyof ServerToClientEvents>(c: Client, event: E, timeout = 3000) {
  return new Promise<Parameters<ServerToClientEvents[E]>[0]>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeout);
    c.once(
      event as never,
      ((payload: never) => {
        clearTimeout(t);
        resolve(payload);
      }) as never,
    );
  });
}

const send = (c: Client, conversationId: string, body: string, clientMsgId = crypto.randomUUID()) =>
  new Promise<{ ok: true; data: MessageDTO } | { ok: false; error: string }>((resolve) =>
    c.emit("message:send", { conversationId, clientMsgId, body }, resolve),
  );

describe("auth", () => {
  it("parses the Better Auth cookie", () => {
    expect(sessionTokenFromCookie("a=b; better-auth.session_token=abcDEF1234567890xyz.sig%3D")).toBe("abcDEF1234567890xyz");
    expect(sessionTokenFromCookie("__Secure-better-auth.session_token=abcDEF1234567890xyz.sig")).toBe("abcDEF1234567890xyz");
    expect(sessionTokenFromCookie("other=1")).toBeNull();
  });

  it("refuses connections without a valid session", async () => {
    await expect(client()).rejects.toThrow("unauthorized");
    await expect(client("better-auth.session_token=doesnotexist1234567.sig")).rejects.toThrow("unauthorized");
  });

  it("refuses expired sessions and non-company emails", async () => {
    const u = await makeUser("Expired");
    await prisma.session.updateMany({ where: { userId: u.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(client(u.cookie)).rejects.toThrow("unauthorized");
    const v = await makeUser("Outsider");
    await prisma.user.update({ where: { id: v.user.id }, data: { email: `${v.user.id.slice(0, 8)}@gmail.com` } });
    await expect(client(v.cookie)).rejects.toThrow("unauthorized");
  });
});

describe("messaging", () => {
  it("delivers messages to conversation members only, with an ack carrying the seq", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const outsider = await w.add("Omar");
    const dm = await openDirectConversation(a.actor, [b.user.id]);
    const [ca, cb, co] = await Promise.all([client(a.cookie), client(b.cookie), client(outsider.cookie)]);

    let leaked = false;
    co.on("message:new", () => (leaked = true));
    const received = next(cb, "message:new");
    const res = await send(ca, dm.id, "Salam!");
    expect(res.ok).toBe(true);
    const msg = await received;
    expect(msg).toMatchObject({ body: "Salam!", senderId: a.user.id, seq: 1 });
    await new Promise((r) => setTimeout(r, 100));
    expect(leaked).toBe(false);

    // A non-member cannot send into the conversation.
    const denied = await send(co, dm.id, "let me in");
    expect(denied).toEqual({ ok: false, error: "Conversation not found." });
  });

  it("replaying the same clientMsgId after a reconnect does not duplicate", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const dm = await openDirectConversation(a.actor, [b.user.id]);
    const ca = await client(a.cookie);
    const id = crypto.randomUUID();
    const first = await send(ca, dm.id, "once", id);
    ca.disconnect();
    const ca2 = await client(a.cookie);
    const second = await send(ca2, dm.id, "once", id);
    expect(first.ok && second.ok && first.data.id === second.data.id).toBe(true);
    expect(await prisma.message.count({ where: { conversationId: dm.id } })).toBe(1);
  });

  it("syncs messages missed while offline", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const dm = await openDirectConversation(a.actor, [b.user.id]);
    const ca = await client(a.cookie);
    await send(ca, dm.id, "one");
    await send(ca, dm.id, "two");
    const cb = await client(b.cookie);
    const missed = await new Promise<MessageDTO[]>((resolve) =>
      cb.emit("sync", { conversations: [{ id: dm.id, afterSeq: 1 }] }, (r) => resolve(r.ok ? r.data : [])),
    );
    expect(missed.map((m) => m.body)).toEqual(["two"]);
  });

  it("broadcasts read receipts and typing to the other member", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const dm = await openDirectConversation(a.actor, [b.user.id]);
    const [ca, cb] = await Promise.all([client(a.cookie), client(b.cookie)]);
    await send(ca, dm.id, "seen?");

    const typing = next(ca, "typing");
    cb.emit("typing:set", { conversationId: dm.id, typing: true });
    expect(await typing).toEqual({ conversationId: dm.id, threadId: null, userId: b.user.id, typing: true });

    const receipt = new Promise((resolve) =>
      ca.on("receipt:updated", (r) => {
        if (r.userId === b.user.id && r.lastReadSeq === 1) resolve(r);
      }),
    );
    cb.emit("message:read", { conversationId: dm.id, seq: 1 });
    await expect(receipt).resolves.toBeTruthy();
  });

  it("ignores typing events for conversations the socket is not in", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const c = await w.add("Chand");
    const dm = await openDirectConversation(a.actor, [b.user.id]);
    const [ca, cc] = await Promise.all([client(a.cookie), client(c.cookie)]);
    let got = false;
    ca.on("typing", () => (got = true));
    cc.emit("typing:set", { conversationId: dm.id, typing: true });
    await new Promise((r) => setTimeout(r, 150));
    expect(got).toBe(false);
  });
});

describe("events from other processes (Redis emitter)", () => {
  it("joins members' live sockets to a newly created channel and delivers its messages", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const ca = await client(a.cookie);
    const emitter = createEmitterPublisher(REDIS_URL);
    const { setRealtimePublisher } = await import("@teamhub/core");
    // Simulate the web app: core publishes through the emitter.
    setRealtimePublisher(emitter.publisher);
    const changed = next(ca, "conversation:changed");
    const channel = await createChannel(w.owner.actor, { name: "floor", memberIds: [a.user.id] });
    expect(await changed).toEqual({ conversationId: channel.id });
    await new Promise((r) => setTimeout(r, 100));
    // Restore the server publisher and post from the owner's socket.
    const { createServerPublisher } = await import("@teamhub/realtime-bus");
    setRealtimePublisher(createServerPublisher(server.io));
    const co = await client(w.owner.cookie);
    const got = next(ca, "message:new");
    await send(co, channel.id, "Shift starts now");
    expect((await got).body).toBe("Shift starts now");
    await emitter.close();
  });

  it("deactivation removes the member from conversation rooms immediately", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const channel = await createChannel(w.owner.actor, { name: "ops", memberIds: [a.user.id] });
    const [ca, co] = await Promise.all([client(a.cookie), client(w.owner.cookie)]);
    const removed = next(ca, "conversation:removed");
    await setMemberActive(w.owner.actor, a.user.id, false);
    expect(await removed).toEqual({ conversationId: channel.id });
    let leaked = false;
    ca.on("message:new", () => (leaked = true));
    await send(co, channel.id, "after deactivation");
    await new Promise((r) => setTimeout(r, 150));
    expect(leaked).toBe(false);
    expect(await send(ca, channel.id, "still here?")).toMatchObject({ ok: false });
  });
});

describe("presence", () => {
  it("goes online on connect, honours away/busy, and goes offline after the last tab closes", async () => {
    const w = await workspace();
    const a = await w.add("Ali");
    const b = await w.add("Bina");
    const cb = await client(b.cookie);
    const changes: { userId: string; state: string }[] = [];
    cb.on("presence:changed", (p) => p.userId === a.user.id && changes.push(p));
    const waitFor = async (state: string) => {
      for (let i = 0; i < 60 && !changes.some((c) => c.state === state); i++) await new Promise((r) => setTimeout(r, 50));
      return changes.at(-1);
    };
    const ca = await client(a.cookie);
    expect(await waitFor("online")).toEqual({ userId: a.user.id, state: "online" });

    ca.emit("presence:set", { state: "busy" });
    expect(await waitFor("busy")).toEqual({ userId: a.user.id, state: "busy" });

    const query = await new Promise<Record<string, string>>((resolve) =>
      cb.emit("presence:query", { userIds: [a.user.id, "not-in-workspace"] }, (r) => resolve(r.ok ? r.data : {})),
    );
    expect(query).toEqual({ [a.user.id]: "busy" });

    ca.disconnect();
    expect(await waitFor("offline")).toEqual({ userId: a.user.id, state: "offline" });
  });
});
