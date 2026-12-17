import { createServer, type Server as HttpServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import {
  type Actor,
  appendNoteUpdate,
  type ClientToServerEvents,
  getNoteState,
  noteRoom,
  conversationRoom,
  DomainError,
  ipAllowed,
  listConversationIdsForUser,
  loadActorById,
  assertNotShiftLocked,
  markDelivered,
  markRead,
  sendMessage,
  type ServerToClientEvents,
  setRealtimePublisher,
  syncMessages,
  userRoom,
  workspaceRoom,
} from "@teamhub/core";
import { prisma } from "@teamhub/db";
import { createServerPublisher } from "@teamhub/realtime-bus";
import { Redis } from "ioredis";
import { Server, type Socket } from "socket.io";
import { z } from "zod";
import { authenticate, type SocketIdentity, sessionStillValid, sessionTokenFromCookie } from "./auth";
import { HEARTBEAT_MS, Presence } from "./presence";

interface SocketData {
  identity: SocketIdentity;
  workspaceIds: string[];
  /** Notes open on this socket: note id → its conversation id. */
  openNotes: Map<string, string>;
}
type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface RealtimeOptions {
  redisUrl: string;
  /** Browser origins allowed to connect (the web app URL). */
  allowedOrigins: string[];
  /** Grace period before announcing someone offline, so a page reload does not flicker. */
  offlineGraceMs?: number;
  sessionCheckMs?: number;
}

const RATE_LIMITS: Record<string, { max: number; perMs: number }> = {
  "message:send": { max: 30, perMs: 10_000 },
  "typing:set": { max: 40, perMs: 10_000 },
  "note:update": { max: 100, perMs: 10_000 },
  default: { max: 120, perMs: 10_000 },
};

function rateLimiter() {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (event: string) => {
    const rule = RATE_LIMITS[event] ?? RATE_LIMITS.default!;
    const now = Date.now();
    const b = buckets.get(event);
    if (!b || b.resetAt <= now) {
      buckets.set(event, { count: 1, resetAt: now + rule.perMs });
      return true;
    }
    b.count += 1;
    return b.count <= rule.max;
  };
}

const errorMessage = (e: unknown) => (e instanceof DomainError ? e.message : "Something went wrong.");

export async function createRealtimeServer(opts: RealtimeOptions) {
  const pub = new Redis(opts.redisUrl);
  const sub = pub.duplicate();
  const presenceRedis = pub.duplicate();
  const presence = new Presence(presenceRedis);
  const offlineGraceMs = opts.offlineGraceMs ?? 5_000;

  const httpServer: HttpServer = createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    cors: { origin: opts.allowedOrigins, credentials: true },
    adapter: createAdapter(pub, sub),
    connectionStateRecovery: undefined,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    // Note edits can be larger than chat messages (pasting a long document).
    maxHttpBufferSize: 512 * 1024,
  });
  setRealtimePublisher(createServerPublisher(io));

  /** Everyone (user ids) with a note open, across all realtime nodes. */
  async function noteEditors(noteId: string) {
    const sockets = await io.in(noteRoom(noteId)).fetchSockets();
    return [...new Set(sockets.map((s) => s.data.identity.userId))];
  }
  async function announceEditors(noteId: string) {
    io.to(noteRoom(noteId)).emit("note:editors", { noteId, userIds: await noteEditors(noteId) });
  }
  function closeNote(socket: AppSocket, noteId: string) {
    if (!socket.data.openNotes.delete(noteId)) return;
    void socket.leave(noteRoom(noteId));
    void announceEditors(noteId).catch(() => {});
  }

  // Removed from a conversation (on any node): its notes stop reaching this socket at once.
  io.of("/").adapter.on("leave-room", (room: string, socketId: string) => {
    if (!room.startsWith("conv:")) return;
    const socket = io.of("/").sockets.get(socketId) as AppSocket | undefined;
    if (!socket?.data.openNotes) return;
    const conversationId = room.slice("conv:".length);
    for (const [noteId, conv] of socket.data.openNotes) if (conv === conversationId) closeNote(socket, noteId);
  });

  // Conversation → workspace, cached briefly (conversations never move workspace).
  const convWorkspace = new Map<string, string>();
  async function workspaceOf(conversationId: string): Promise<string | null> {
    const hit = convWorkspace.get(conversationId);
    if (hit) return hit;
    if (!z.string().uuid().safeParse(conversationId).success) return null;
    const c = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true } });
    if (c) convWorkspace.set(conversationId, c.workspaceId);
    return c?.workspaceId ?? null;
  }

  async function noteConversation(noteId: string): Promise<string> {
    if (!z.string().uuid().safeParse(noteId).success) throw new DomainError("Note not found.", "NOT_FOUND");
    const n = await prisma.note.findUnique({ where: { id: noteId }, select: { conversationId: true } });
    if (!n) throw new DomainError("Note not found.", "NOT_FOUND");
    return n.conversationId;
  }

  /** The client's address: the first X-Forwarded-For hop set by the reverse proxy, else the TCP peer. */
  function socketIp(socket: AppSocket): string | null {
    const fwd = socket.handshake.headers["x-forwarded-for"];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
    return first || socket.handshake.address || null;
  }

  async function actorFor(socket: AppSocket, conversationId: string): Promise<Actor> {
    const workspaceId = await workspaceOf(conversationId);
    if (!workspaceId) throw new DomainError("Conversation not found.", "NOT_FOUND");
    // Re-read membership on every event: role changes and deactivation apply immediately.
    return loadActorById(socket.data.identity.userId, workspaceId, socketIp(socket));
  }

  /** Workspaces this socket may follow: active memberships whose IP allowlist admits the client's address. */
  async function activeWorkspaceIds(userId: string, ip: string | null): Promise<string[]> {
    const rows = await prisma.workspaceMember.findMany({
      where: { userId, status: "ACTIVE", user: { isActive: true } },
      select: { workspaceId: true, role: true, workspace: { select: { ipAllowlist: true } } },
    });
    return rows.filter((r) => r.role === "OWNER" || ipAllowed(ip, r.workspace.ipAllowlist)).map((r) => r.workspaceId);
  }

  function broadcastPresence(socket: AppSocket, state: "online" | "away" | "busy" | "offline") {
    const rooms = socket.data.workspaceIds.map(workspaceRoom);
    if (rooms.length) io.to(rooms).emit("presence:changed", { userId: socket.data.identity.userId, state });
  }

  io.use(async (socket, next) => {
    try {
      const identity = await authenticate(sessionTokenFromCookie(socket.handshake.headers.cookie));
      if (!identity) return next(new Error("unauthorized"));
      socket.data.identity = identity;
      socket.data.workspaceIds = await activeWorkspaceIds(identity.userId, socketIp(socket));
      socket.data.openNotes = new Map();
      next();
    } catch (e) {
      console.error("[realtime] auth error", e);
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", async (socket: AppSocket) => {
    const { userId } = socket.data.identity;
    const allow = rateLimiter();
    let heartbeat: NodeJS.Timeout | undefined;
    let sessionCheck: NodeJS.Timeout | undefined;
    // Handlers are registered synchronously (below) so nothing a client sends right after connecting is lost;
    // room joins and presence happen after them.

    const guard =
      <A extends unknown[]>(event: string, fn: (...args: A) => Promise<void> | void) =>
      (...args: A) => {
        const ack = args[args.length - 1];
        if (!allow(event)) {
          if (typeof ack === "function") ack({ ok: false, error: "You are doing that too fast. Slow down a little." });
          return;
        }
        Promise.resolve(fn(...args)).catch((e) => {
          if (!(e instanceof DomainError)) console.error(`[realtime] ${event} failed`, e);
          if (typeof ack === "function") ack({ ok: false, error: errorMessage(e) });
        });
      };

    socket.on(
      "message:send",
      guard("message:send", async (input, ack) => {
        if (typeof ack !== "function") return;
        const actor = await actorFor(socket, String(input?.conversationId ?? ""));
        await assertNotShiftLocked(actor); // the post-shift lock stops chatting too
        const message = await sendMessage(actor, input);
        ack({ ok: true, data: message });
      }),
    );

    socket.on(
      "message:read",
      guard("message:read", async (input) => {
        await markRead(await actorFor(socket, String(input?.conversationId ?? "")), input.conversationId, Number(input.seq));
      }),
    );

    socket.on(
      "message:delivered",
      guard("message:delivered", async (input) => {
        await markDelivered(await actorFor(socket, String(input?.conversationId ?? "")), input.conversationId, Number(input.seq));
      }),
    );

    socket.on(
      "typing:set",
      guard("typing:set", (input) => {
        const conversationId = String(input?.conversationId ?? "");
        // Rooms are joined only after a membership check, so room membership is the authorization here.
        if (!socket.rooms.has(conversationRoom(conversationId))) return;
        const threadId = typeof input.threadId === "string" && /^[0-9a-f-]{36}$/i.test(input.threadId) ? input.threadId : null;
        socket
          .to(conversationRoom(conversationId))
          .emit("typing", { conversationId, threadId, userId, typing: input.typing === true });
      }),
    );

    socket.on(
      "presence:set",
      guard("presence:set", async (input) => {
        const state = input?.state;
        if (state !== "online" && state !== "away" && state !== "busy") return;
        await presence.setState(userId, state);
        broadcastPresence(socket, state);
      }),
    );

    socket.on(
      "presence:query",
      guard("presence:query", async (input, ack) => {
        if (typeof ack !== "function") return;
        const ids = z.array(z.string().min(1)).max(500).safeParse(input?.userIds);
        if (!ids.success) return ack({ ok: false, error: "Invalid request." });
        // Only reveal presence of people who share an active workspace with the caller.
        const visible = await prisma.workspaceMember.findMany({
          where: { userId: { in: ids.data }, workspaceId: { in: socket.data.workspaceIds }, status: "ACTIVE" },
          select: { userId: true },
          distinct: ["userId"],
        });
        ack({ ok: true, data: await presence.get(visible.map((v) => v.userId)) });
      }),
    );

    socket.on(
      "sync",
      guard("sync", async (input, ack) => {
        if (typeof ack !== "function") return;
        const list = z
          .array(z.object({ id: z.string().uuid(), afterSeq: z.number().int().min(0) }))
          .max(100)
          .safeParse(input?.conversations);
        if (!list.success) return ack({ ok: false, error: "Invalid request." });
        const byWorkspace = new Map<string, { id: string; afterSeq: number }[]>();
        for (const c of list.data) {
          const ws = await workspaceOf(c.id);
          if (ws) byWorkspace.set(ws, [...(byWorkspace.get(ws) ?? []), c]);
        }
        const out = [];
        for (const [ws, convs] of byWorkspace) {
          try {
            out.push(...(await syncMessages(await loadActorById(userId, ws), convs)));
          } catch {
            // No longer a member of that workspace.
          }
        }
        ack({ ok: true, data: out });
      }),
    );

    // ── Collaborative notes: Yjs edits relayed between editors and stored as they arrive ──
    socket.on(
      "note:open",
      guard("note:open", async (input, ack) => {
        if (typeof ack !== "function") return;
        const noteId = String(input?.noteId ?? "");
        const conversationId = await noteConversation(noteId);
        const actor = await actorFor(socket, conversationId);
        await assertNotShiftLocked(actor);
        const { state } = await getNoteState(actor, noteId);
        socket.data.openNotes.set(noteId, conversationId);
        await socket.join(noteRoom(noteId));
        ack({ ok: true, data: { state } });
        await announceEditors(noteId);
      }),
    );

    socket.on(
      "note:close",
      guard("note:close", (input) => closeNote(socket, String(input?.noteId ?? ""))),
    );

    socket.on(
      "note:update",
      guard("note:update", async (input, ack) => {
        const noteId = String(input?.noteId ?? "");
        const conversationId = socket.data.openNotes.get(noteId);
        if (!conversationId) throw new DomainError("Open the note first.", "INVALID");
        // Membership is checked again on every edit (appendNoteUpdate → loadNote).
        const actor = await actorFor(socket, conversationId);
        await assertNotShiftLocked(actor);
        await appendNoteUpdate(actor, noteId, input.update);
        socket.to(noteRoom(noteId)).emit("note:update", { noteId, update: input.update });
        if (typeof ack === "function") ack({ ok: true, data: null });
      }),
    );

    socket.on("disconnect", () => {
      for (const noteId of [...socket.data.openNotes.keys()]) void announceEditors(noteId).catch(() => {});
      clearInterval(heartbeat);
      clearInterval(sessionCheck);
      setTimeout(async () => {
        try {
          if (await presence.disconnect(userId, socket.id)) broadcastPresence(socket, "offline");
        } catch (e) {
          console.error("[realtime] presence disconnect failed", e);
        }
      }, offlineGraceMs);
    });

    const conversationIds = await listConversationIdsForUser(userId, socket.data.workspaceIds);
    await socket.join([
      userRoom(userId),
      ...socket.data.workspaceIds.map(workspaceRoom),
      ...conversationIds.map(conversationRoom),
    ]);

    if (await presence.connect(userId, socket.id)) broadcastPresence(socket, "online");
    if (socket.disconnected) {
      // Closed while we were setting up: undo, so the user is not left "online".
      if (await presence.disconnect(userId, socket.id)) broadcastPresence(socket, "offline");
      return;
    }

    heartbeat = setInterval(() => void presence.heartbeat(userId, socket.id).catch(() => {}), HEARTBEAT_MS);
    sessionCheck = setInterval(async () => {
      if (!(await sessionStillValid(socket.data.identity).catch(() => true))) {
        socket.emit("session:revoked");
        socket.disconnect(true);
      }
    }, opts.sessionCheckMs ?? 60_000);
    // Rooms are joined: the client can now sync anything it missed.
    socket.emit("ready");
  });

  return {
    io,
    httpServer,
    async close() {
      io.close();
      await Promise.allSettled([pub.quit(), sub.quit(), presenceRedis.quit()]);
    },
  };
}
