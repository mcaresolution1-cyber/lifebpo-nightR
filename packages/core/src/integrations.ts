import { randomUUID } from "node:crypto";
import { prisma, type Prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { appendSystemMessage } from "./conversations";
import { type Actor, assertCan } from "./context";
import { conflict, DomainError, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { listMessages, sendMessage } from "./messages";
import { checkIntegrationUrl, postSigned } from "./outbound";
import { rateLimit } from "./ratelimit";
import type { MessageDTO } from "./realtime-types";
import { generateToken, hashToken } from "./tokens";

/** Bot API and incoming webhook failures that mean "who are you?" map to 401. */
export class UnauthorizedError extends DomainError {
  constructor(message = "Invalid or revoked token.") {
    super(message, "FORBIDDEN");
    this.name = "UnauthorizedError";
  }
}

export const BOT_EVENTS = ["message.created"] as const;
export type BotEvent = (typeof BOT_EVENTS)[number];

/** Built-in slash commands; custom commands cannot take these names. */
export const BUILTIN_COMMANDS = [
  { command: "help", usage: "", description: "List the commands you can use." },
  { command: "todo", usage: "<title>", description: "Add a to-do to this chat." },
  { command: "status", usage: "<text> | clear", description: "Set or clear your status." },
  { command: "mute", usage: "", description: "Mute this chat." },
  { command: "unmute", usage: "", description: "Unmute this chat." },
] as const;

const BOT_TOKEN_PREFIX = "thb_";
const HOOK_TOKEN_PREFIX = "thw_";
const DELIVERY_KEEP = 50;
const COMMAND_TIMEOUT_MS = 5_000;
export const WEBHOOK_TIMEOUT_MS = 10_000;
/** BullMQ queue for outgoing webhook deliveries (worker only). */
export const WEBHOOK_QUEUE = "webhooks";

export interface BotHookDTO {
  id: string;
  conversationId: string;
  conversationName: string;
  tokenHint: string;
  lastUsedAt: string | null;
  createdAt: string;
}
export interface SlashCommandDTO {
  id: string;
  botId: string;
  command: string;
  description: string;
  usage: string;
}
export interface DeliveryDTO {
  id: string;
  event: string;
  status: "PENDING" | "DELIVERED" | "FAILED";
  attempts: number;
  statusCode: number | null;
  error: string | null;
  createdAt: string;
}
export interface BotDTO {
  id: string;
  userId: string;
  name: string;
  description: string;
  active: boolean;
  tokenHint: string | null;
  outgoingUrl: string | null;
  signingSecret: string;
  events: string[];
  channels: { id: string; name: string }[];
  hooks: BotHookDTO[];
  commands: SlashCommandDTO[];
  deliveries: DeliveryDTO[];
}

const botInclude = {
  user: { select: { name: true } },
  hooks: { include: { conversation: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
  commands: { orderBy: { command: "asc" } },
  deliveries: { orderBy: { createdAt: "desc" }, take: 15 },
} satisfies Prisma.BotInclude;
type BotRow = Prisma.BotGetPayload<{ include: typeof botInclude }>;

async function toBotDTO(b: BotRow): Promise<BotDTO> {
  const channels = await prisma.conversationMember.findMany({
    where: { userId: b.userId, conversation: { kind: "CHANNEL", archivedAt: null } },
    select: { conversation: { select: { id: true, name: true } } },
    orderBy: { conversation: { name: "asc" } },
  });
  return {
    id: b.id,
    userId: b.userId,
    name: b.user.name,
    description: b.description,
    active: b.active,
    tokenHint: b.tokenHint,
    outgoingUrl: b.outgoingUrl,
    signingSecret: b.signingSecret,
    events: b.events,
    channels: channels.map((c) => ({ id: c.conversation.id, name: c.conversation.name ?? "" })),
    hooks: b.hooks.map((h) => ({
      id: h.id,
      conversationId: h.conversationId,
      conversationName: h.conversation.name ?? "",
      tokenHint: h.tokenHint,
      lastUsedAt: h.lastUsedAt?.toISOString() ?? null,
      createdAt: h.createdAt.toISOString(),
    })),
    commands: b.commands.map(toCommandDTO),
    deliveries: b.deliveries.map((d) => ({
      id: d.id,
      event: d.event,
      status: d.status,
      attempts: d.attempts,
      statusCode: d.statusCode,
      error: d.error,
      createdAt: d.createdAt.toISOString(),
    })),
  };
}

function toCommandDTO(c: { id: string; botId: string; command: string; description: string; usage: string }): SlashCommandDTO {
  return { id: c.id, botId: c.botId, command: c.command, description: c.description, usage: c.usage };
}

async function loadBot(actor: Actor, id: string): Promise<BotRow> {
  assertCan(actor, "workspace.manage");
  if (!z.string().uuid().safeParse(id).success) throw notFound("Bot not found.");
  const b = await prisma.bot.findUnique({ where: { id }, include: botInclude });
  if (!b || b.workspaceId !== actor.workspaceId) throw notFound("Bot not found.");
  return b;
}

const newToken = (prefix: string) => {
  const token = `${prefix}${generateToken(30)}`;
  return { token, hash: hashToken(token), hint: token.slice(-4) };
};

// ── Bots (admins) ──────────────────────────────────────────────────────────────────────────────────

export async function listBots(actor: Actor): Promise<BotDTO[]> {
  assertCan(actor, "workspace.manage");
  const rows = await prisma.bot.findMany({
    where: { workspaceId: actor.workspaceId },
    include: botInclude,
    orderBy: { createdAt: "asc" },
  });
  return Promise.all(rows.map(toBotDTO));
}

const botName = z
  .string()
  .trim()
  .min(2, "Name the bot (at least 2 characters).")
  .max(40, "Bot names can be at most 40 characters.");
const createInput = z.object({ name: botName, description: z.string().trim().max(300).default("") });

/** Creates a bot with its own account. The API token is returned once. */
export async function createBot(actor: Actor, input: unknown): Promise<{ bot: BotDTO; token: string }> {
  assertCan(actor, "workspace.manage");
  const parsed = createInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid bot.");
  const { name, description } = parsed.data;
  const taken = await prisma.bot.count({
    where: { workspaceId: actor.workspaceId, user: { name: { equals: name, mode: "insensitive" } } },
  });
  if (taken) throw conflict("A bot with that name already exists.");
  const { token, hash, hint } = newToken(BOT_TOKEN_PREFIX);
  const id = await prisma.$transaction(async (tx) => {
    const userId = randomUUID();
    // Not a deliverable address and no password or sign-in account: bots can never sign in.
    await tx.user.create({ data: { id: userId, name, email: `bot-${userId}@bots.invalid`, isBot: true } });
    const bot = await tx.bot.create({
      data: {
        workspaceId: actor.workspaceId,
        userId,
        description,
        tokenHash: hash,
        tokenHint: hint,
        signingSecret: generateToken(32),
        createdById: actor.userId,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.created",
      targetType: "bot",
      targetId: bot.id,
      ip: actor.ip,
      meta: { name },
    });
    return bot.id;
  });
  return { bot: await toBotDTO(await loadBot(actor, id)), token };
}

const updateInput = z
  .object({
    name: botName,
    description: z.string().trim().max(300),
    active: z.boolean(),
    outgoingUrl: z.string().trim().max(500).nullable(),
    events: z.array(z.enum(BOT_EVENTS)).max(BOT_EVENTS.length),
    channelIds: z.array(z.string().uuid()).max(200),
  })
  .partial()
  .strict();

/** Changes a bot; `channelIds` is the full list of channels it should be in. */
export async function updateBot(actor: Actor, id: string, input: unknown): Promise<BotDTO> {
  const b = await loadBot(actor, id);
  const parsed = updateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid bot.");
  const d = parsed.data;
  const outgoingUrl = d.outgoingUrl === undefined ? undefined : d.outgoingUrl || null;
  if (outgoingUrl) {
    const problem = checkIntegrationUrl(outgoingUrl);
    if (problem) throw invalid(problem);
  }
  if (d.name && d.name.toLowerCase() !== b.user.name.toLowerCase()) {
    const taken = await prisma.bot.count({
      where: { workspaceId: actor.workspaceId, id: { not: b.id }, user: { name: { equals: d.name, mode: "insensitive" } } },
    });
    if (taken) throw conflict("A bot with that name already exists.");
  }
  const joined: string[] = [];
  const left: string[] = [];
  const posted: MessageDTO[] = [];
  await prisma.$transaction(async (tx) => {
    if (d.name) await tx.user.update({ where: { id: b.userId }, data: { name: d.name } });
    await tx.bot.update({
      where: { id: b.id },
      data: {
        ...(d.description !== undefined ? { description: d.description } : {}),
        ...(d.active !== undefined ? { active: d.active } : {}),
        ...(outgoingUrl !== undefined ? { outgoingUrl } : {}),
        ...(d.events ? { events: [...new Set(d.events)] } : {}),
      },
    });
    if (d.channelIds) {
      const want = new Set(d.channelIds);
      const channels = await tx.conversation.findMany({
        where: { id: { in: [...want] }, workspaceId: actor.workspaceId, kind: "CHANNEL", archivedAt: null },
        select: {
          id: true,
          isAnnouncement: true,
          visibility: true,
          members: { where: { userId: actor.userId }, select: { userId: true } },
        },
      });
      if (channels.length !== want.size) throw invalid("Pick channels from this workspace that are not archived.");
      const current0 = new Set(
        (await tx.conversationMember.findMany({ where: { userId: b.userId }, select: { conversationId: true } })).map(
          (c) => c.conversationId,
        ),
      );
      // A bot reads what it is added to, so only add it to private channels you can read yourself.
      if (channels.some((c) => c.visibility === "PRIVATE" && !c.members.length && !current0.has(c.id)))
        throw forbidden("You can only add a bot to private channels you are in.");
      const current = await tx.conversationMember.findMany({
        where: { userId: b.userId, conversation: { kind: "CHANNEL" } },
        select: { conversationId: true },
      });
      const have = new Set(current.map((c) => c.conversationId));
      const name = d.name ?? b.user.name;
      for (const c of channels) {
        if (have.has(c.id)) continue;
        // Bots post in announcement channels only where an admin added them, so they are channel admins there.
        await tx.conversationMember.create({
          data: { conversationId: c.id, userId: b.userId, role: c.isAnnouncement ? "ADMIN" : "MEMBER" },
        });
        posted.push(
          await appendSystemMessage(tx, c.id, actor.userId, `The ${name} bot was added. It can read and post messages here.`, {
            type: "added",
          }),
        );
        joined.push(c.id);
      }
      for (const cid of have) {
        if (want.has(cid)) continue;
        await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId: cid, userId: b.userId } } });
        await tx.incomingWebhook.deleteMany({ where: { botId: b.id, conversationId: cid } });
        posted.push(await appendSystemMessage(tx, cid, actor.userId, `The ${name} bot was removed.`, { type: "removed" }));
        left.push(cid);
      }
    }
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.updated",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: { fields: Object.keys(d), joined, left },
    });
  });
  for (const m of posted) realtime().toConversation(m.conversationId, "message:new", m);
  for (const cid of [...joined, ...left]) realtime().toConversation(cid, "conversation:changed", { conversationId: cid });
  return toBotDTO(await loadBot(actor, id));
}

export async function regenerateBotToken(actor: Actor, id: string): Promise<{ token: string }> {
  const b = await loadBot(actor, id);
  const { token, hash, hint } = newToken(BOT_TOKEN_PREFIX);
  await prisma.$transaction(async (tx) => {
    await tx.bot.update({ where: { id: b.id }, data: { tokenHash: hash, tokenHint: hint } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.token_regenerated",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: {},
    });
  });
  return { token };
}

/** Removes a bot: its token, webhooks and commands stop working; its past messages stay. */
export async function deleteBot(actor: Actor, id: string): Promise<void> {
  const b = await loadBot(actor, id);
  const channels = await prisma.conversationMember.findMany({ where: { userId: b.userId }, select: { conversationId: true } });
  await prisma.$transaction(async (tx) => {
    await tx.conversationMember.deleteMany({ where: { userId: b.userId } });
    await tx.user.update({ where: { id: b.userId }, data: { isActive: false } });
    await tx.bot.delete({ where: { id: b.id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.deleted",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: { name: b.user.name },
    });
  });
  for (const c of channels)
    realtime().toConversation(c.conversationId, "conversation:changed", { conversationId: c.conversationId });
}

/** Bot accounts in a workspace (including removed ones, so their old messages keep a name). */
export async function workspaceBots(workspaceId: string): Promise<{ userId: string; name: string }[]> {
  const rows = await prisma.user.findMany({
    where: { isBot: true, bot: { workspaceId } },
    select: { id: true, name: true },
  });
  const removed = await prisma.user.findMany({
    where: { isBot: true, bot: null, messages: { some: { conversation: { workspaceId } } } },
    select: { id: true, name: true },
  });
  return [...rows, ...removed].map((u) => ({ userId: u.id, name: u.name }));
}

// ── Incoming webhooks ──────────────────────────────────────────────────────────────────────────────

/** Adds an incoming webhook for a channel (the bot joins it). The token is returned once. */
export async function createIncomingWebhook(
  actor: Actor,
  botId: string,
  conversationId: string,
): Promise<{ hook: BotHookDTO; token: string }> {
  const b = await loadBot(actor, botId);
  if (!z.string().uuid().safeParse(conversationId).success) throw notFound("Channel not found.");
  const inChannel = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: b.userId } },
  });
  if (!inChannel) {
    const current = await prisma.conversationMember.findMany({
      where: { userId: b.userId, conversation: { kind: "CHANNEL" } },
      select: { conversationId: true },
    });
    await updateBot(actor, botId, { channelIds: [...current.map((c) => c.conversationId), conversationId] });
  }
  const { token, hash, hint } = newToken(HOOK_TOKEN_PREFIX);
  const hook = await prisma.$transaction(async (tx) => {
    const h = await tx.incomingWebhook.create({
      data: { botId: b.id, conversationId, tokenHash: hash, tokenHint: hint },
      include: { conversation: { select: { name: true } } },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.webhook_created",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: { conversationId },
    });
    return h;
  });
  return {
    hook: {
      id: hook.id,
      conversationId,
      conversationName: hook.conversation.name ?? "",
      tokenHint: hint,
      lastUsedAt: null,
      createdAt: hook.createdAt.toISOString(),
    },
    token,
  };
}

export async function deleteIncomingWebhook(actor: Actor, botId: string, hookId: string): Promise<void> {
  const b = await loadBot(actor, botId);
  const h = b.hooks.find((x) => x.id === hookId);
  if (!h) throw notFound("Webhook not found.");
  await prisma.$transaction(async (tx) => {
    await tx.incomingWebhook.delete({ where: { id: h.id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.webhook_deleted",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: { conversationId: h.conversationId },
    });
  });
}

const hookInput = z.object({
  text: z
    .string({ error: 'Send JSON like {"text": "Hello"}.' })
    .trim()
    .min(1, "Send some text.")
    .max(8000, "Messages can be at most 8,000 characters."),
});

/** Posts a message from an incoming webhook (POST /api/hooks/<token> with {"text": "..."}). */
export async function postIncomingWebhook(token: string, input: unknown): Promise<MessageDTO> {
  if (!token.startsWith(HOOK_TOKEN_PREFIX)) throw new UnauthorizedError("Unknown webhook.");
  const h = await prisma.incomingWebhook.findUnique({ where: { tokenHash: hashToken(token) }, include: { bot: true } });
  if (!h || !h.bot.active) throw new UnauthorizedError("Unknown webhook.");
  await rateLimit(`hook:${h.id}`, 60);
  const parsed = hookInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? 'Send JSON like {"text": "Hello"}.');
  const actor = await botActor(h.bot);
  const message = await sendMessage(actor, {
    conversationId: h.conversationId,
    clientMsgId: `hook:${randomUUID()}`,
    body: parsed.data.text,
  });
  await prisma.incomingWebhook.update({ where: { id: h.id }, data: { lastUsedAt: new Date() } });
  return message;
}

// ── Bot API ────────────────────────────────────────────────────────────────────────────────────────

async function botActor(bot: { userId: string; workspaceId: string }): Promise<Actor> {
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: bot.workspaceId }, include: { grants: true } });
  // Bots act with agent rights and only in the channels they were added to.
  return { userId: bot.userId, workspaceId: ws.id, workspaceSlug: ws.slug, role: "AGENT", grants: ws.grants, ip: null };
}

export interface BotSession {
  botId: string;
  name: string;
  actor: Actor;
}

/** Resolves "Authorization: Bearer thb_…" to the bot acting. */
export async function authenticateBot(authorization: string | null): Promise<BotSession> {
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !token.startsWith(BOT_TOKEN_PREFIX))
    throw new UnauthorizedError('Send the bot token as "Authorization: Bearer thb_…".');
  const bot = await prisma.bot.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { name: true } } },
  });
  if (!bot) throw new UnauthorizedError();
  if (!bot.active) throw forbidden("This bot is turned off.");
  await rateLimit(`bot:${bot.id}`, 120);
  return { botId: bot.id, name: bot.user.name, actor: await botActor(bot) };
}

export async function botConversations(s: BotSession) {
  const rows = await prisma.conversationMember.findMany({
    where: { userId: s.actor.userId, conversation: { archivedAt: null } },
    select: { conversation: { select: { id: true, name: true, kind: true, isAnnouncement: true } } },
  });
  return rows.map((r) => ({ id: r.conversation.id, name: r.conversation.name, kind: r.conversation.kind }));
}

export async function botReadMessages(s: BotSession, conversationId: string, limit: number) {
  const page = await listMessages(s.actor, conversationId, { limit: Math.min(Math.max(limit || 20, 1), 100) });
  return page.messages.map((m) => ({
    id: m.id,
    senderId: m.senderId,
    text: m.body,
    kind: m.kind,
    threadId: m.parentId,
    createdAt: m.createdAt,
  }));
}

const botPostInput = z.object({
  text: z
    .string({ error: 'Send JSON like {"text": "Hello"}.' })
    .trim()
    .min(1, "Send some text.")
    .max(8000, "Messages can be at most 8,000 characters."),
  threadId: z.string().uuid().optional(),
  clientMsgId: z.string().min(8).max(64).optional(),
});

export async function botPostMessage(s: BotSession, conversationId: string, input: unknown): Promise<MessageDTO> {
  const parsed = botPostInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid message.");
  const { text, threadId, clientMsgId } = parsed.data;
  return sendMessage(s.actor, {
    conversationId,
    clientMsgId: clientMsgId ?? `bot:${randomUUID()}`,
    body: text,
    ...(threadId ? { parentId: threadId } : {}),
  });
}

// ── Slash commands ─────────────────────────────────────────────────────────────────────────────────

const commandInput = z.object({
  command: z
    .string()
    .trim()
    .transform((c) => c.replace(/^\//, "").toLowerCase())
    .pipe(z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/, "Commands are 2–32 letters, digits, - or _, starting with a letter.")),
  description: z.string().trim().max(120).default(""),
  usage: z.string().trim().max(80).default(""),
});

export async function saveSlashCommand(actor: Actor, botId: string, input: unknown): Promise<SlashCommandDTO> {
  const b = await loadBot(actor, botId);
  const parsed = commandInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid command.");
  const d = parsed.data;
  if (BUILTIN_COMMANDS.some((c) => c.command === d.command)) throw conflict(`/${d.command} is built in.`);
  try {
    const c = await prisma.$transaction(async (tx) => {
      const row = await tx.slashCommand.create({ data: { workspaceId: actor.workspaceId, botId: b.id, ...d } });
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "bot.command_created",
        targetType: "bot",
        targetId: b.id,
        ip: actor.ip,
        meta: { command: d.command },
      });
      return row;
    });
    return toCommandDTO(c);
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw conflict(`/${d.command} is already taken.`);
    throw e;
  }
}

export async function deleteSlashCommand(actor: Actor, botId: string, commandId: string): Promise<void> {
  const b = await loadBot(actor, botId);
  const c = b.commands.find((x) => x.id === commandId);
  if (!c) throw notFound("Command not found.");
  await prisma.$transaction(async (tx) => {
    await tx.slashCommand.delete({ where: { id: c.id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "bot.command_deleted",
      targetType: "bot",
      targetId: b.id,
      ip: actor.ip,
      meta: { command: c.command },
    });
  });
}

/** Commands for the composer's suggestions: built-ins plus those of active bots with a URL. */
export async function availableCommands(actor: Actor): Promise<{ command: string; usage: string; description: string }[]> {
  const custom = await prisma.slashCommand.findMany({
    where: { workspaceId: actor.workspaceId, bot: { active: true, outgoingUrl: { not: null } } },
    orderBy: { command: "asc" },
  });
  return [
    ...BUILTIN_COMMANDS.map((c) => ({ ...c })),
    ...custom.map((c) => ({ command: c.command, usage: c.usage, description: c.description })),
  ];
}

export interface CommandResult {
  /** Shown only to the person who ran the command. */
  ephemeral: string | null;
  /** Set when the command posted a message in the chat. */
  messageId: string | null;
}

export interface BuiltinHandlers {
  todo(actor: Actor, conversationId: string, title: string): Promise<unknown>;
  status(actor: Actor, text: string | null): Promise<unknown>;
  mute(actor: Actor, conversationId: string, muted: boolean): Promise<unknown>;
}

const runInput = z.object({
  conversationId: z.string().uuid(),
  text: z.string().trim().min(2).max(4000),
  threadId: z.string().uuid().optional(),
});

/** Runs "/command text" typed in a chat the actor belongs to. */
export async function runSlashCommand(actor: Actor, input: unknown, builtins: BuiltinHandlers): Promise<CommandResult> {
  const parsed = runInput.safeParse(input);
  if (!parsed.success) throw invalid("Type a command, like /help.");
  const { conversationId, threadId } = parsed.data;
  const m = parsed.data.text.match(/^\/([a-zA-Z][\w-]*)(?:\s+([\s\S]*))?$/);
  if (!m) throw invalid("Type a command, like /help.");
  const name = m[1]!.toLowerCase();
  const args = (m[2] ?? "").trim();
  const me = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    include: { conversation: { select: { workspaceId: true, name: true, kind: true } } },
  });
  if (!me || me.conversation.workspaceId !== actor.workspaceId) throw notFound("Conversation not found.");
  await rateLimit(`cmd:${actor.userId}`, 30);
  const done = (ephemeral: string | null): CommandResult => ({ ephemeral, messageId: null });

  switch (name) {
    case "help": {
      const list = await availableCommands(actor);
      return done(list.map((c) => `/${c.command}${c.usage ? ` ${c.usage}` : ""}: ${c.description || "—"}`).join("\n"));
    }
    case "todo":
      if (!args) throw invalid("Add a title: /todo Call the customer back");
      await builtins.todo(actor, conversationId, args);
      return done(`Added a to-do: ${args}`);
    case "status":
      if (!args) throw invalid("Add your status, or /status clear");
      await builtins.status(actor, args.toLowerCase() === "clear" ? null : args);
      return done(args.toLowerCase() === "clear" ? "Your status is cleared." : `Your status is now “${args}”.`);
    case "mute":
    case "unmute":
      await builtins.mute(actor, conversationId, name === "mute");
      return done(name === "mute" ? "Muted. You will not be alerted about this chat." : "Unmuted.");
  }

  const cmd = await prisma.slashCommand.findUnique({
    where: { workspaceId_command: { workspaceId: actor.workspaceId, command: name } },
    include: { bot: true },
  });
  if (!cmd || !cmd.bot.active || !cmd.bot.outgoingUrl) throw invalid(`There is no /${name} command. Type /help for the list.`);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: actor.userId },
    select: { id: true, name: true, email: true },
  });
  let res;
  try {
    res = await postSigned(
      cmd.bot.outgoingUrl,
      cmd.bot.signingSecret,
      {
        type: "command",
        command: `/${name}`,
        text: args,
        user,
        conversation: { id: conversationId, name: me.conversation.name, kind: me.conversation.kind },
        threadId: threadId ?? null,
        workspace: { id: actor.workspaceId, slug: actor.workspaceSlug },
      },
      COMMAND_TIMEOUT_MS,
    );
  } catch (e) {
    throw invalid(`/${name} did not answer: ${(e as Error).message}`);
  }
  if (res.status < 200 || res.status >= 300) throw invalid(`/${name} did not work (the service answered ${res.status}).`);
  let reply: { text?: unknown; visibility?: unknown } = {};
  try {
    reply = res.body ? (JSON.parse(res.body) as typeof reply) : {};
  } catch {
    reply = { text: res.body };
  }
  const text = typeof reply.text === "string" ? reply.text.trim().slice(0, 8000) : "";
  if (!text) return done(null);
  if (reply.visibility === "channel") {
    const inChat = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: cmd.bot.userId } },
    });
    if (inChat) {
      const posted = await sendMessage(await botActor(cmd.bot), {
        conversationId,
        clientMsgId: `cmd:${randomUUID()}`,
        body: text,
        ...(threadId ? { parentId: threadId } : {}),
      });
      return { ephemeral: null, messageId: posted.id };
    }
  }
  return done(text);
}

// ── Outgoing events (worker) ───────────────────────────────────────────────────────────────────────

/** Records a delivery for every bot that should hear about a new message; returns their ids. */
export async function planMessageDeliveries(
  messageId: string,
  appUrl = process.env.APP_URL ?? "http://localhost:3000",
): Promise<string[]> {
  const m = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      sender: { select: { id: true, name: true, isBot: true } },
      conversation: { select: { id: true, name: true, kind: true, workspace: { select: { id: true, slug: true } } } },
    },
  });
  if (!m || m.kind === "SYSTEM" || m.deletedAt) return [];
  const bots = await prisma.bot.findMany({
    where: {
      active: true,
      outgoingUrl: { not: null },
      events: { has: "message.created" },
      workspaceId: m.conversation.workspace.id,
      user: { conversationMemberships: { some: { conversationId: m.conversationId } } },
      ...(m.senderId ? { userId: { not: m.senderId } } : {}),
    },
    select: { id: true },
  });
  if (!bots.length) return [];
  const base = appUrl.replace(/\/$/, "");
  const ids: string[] = [];
  for (const b of bots) {
    const payload = {
      type: "message.created",
      workspace: m.conversation.workspace,
      bot: { id: b.id },
      conversation: { id: m.conversationId, name: m.conversation.name, kind: m.conversation.kind },
      message: {
        id: m.id,
        text: m.body,
        threadId: m.parentId,
        sender: m.sender ? { id: m.sender.id, name: m.sender.name, isBot: m.sender.isBot } : null,
        createdAt: m.createdAt.toISOString(),
        url: `${base}/w/${m.conversation.workspace.slug}/c/${m.conversationId}?msg=${m.id}`,
      },
    };
    const d = await prisma.webhookDelivery.create({ data: { botId: b.id, event: "message.created", payload } });
    ids.push(d.id);
    // Keep the recent history short.
    const old = await prisma.webhookDelivery.findMany({
      where: { botId: b.id },
      orderBy: { createdAt: "desc" },
      skip: DELIVERY_KEEP,
      select: { id: true },
    });
    if (old.length) await prisma.webhookDelivery.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  }
  return ids;
}

/** Sends one delivery. Throws on failure so the queue retries; `final` marks the last attempt. */
export async function sendDelivery(deliveryId: string, final: boolean): Promise<"delivered" | "skipped"> {
  const d = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { bot: true } });
  if (!d || d.status !== "PENDING") return "skipped";
  if (!d.bot.active || !d.bot.outgoingUrl) {
    await prisma.webhookDelivery.update({ where: { id: d.id }, data: { status: "FAILED", error: "The bot was turned off." } });
    return "skipped";
  }
  try {
    const res = await postSigned(d.bot.outgoingUrl, d.bot.signingSecret, d.payload, WEBHOOK_TIMEOUT_MS);
    if (res.status < 200 || res.status >= 300)
      throw Object.assign(new Error(`Answered ${res.status}.`), { statusCode: res.status });
    await prisma.webhookDelivery.update({
      where: { id: d.id },
      data: { status: "DELIVERED", attempts: { increment: 1 }, statusCode: res.status, error: null, deliveredAt: new Date() },
    });
    return "delivered";
  } catch (e) {
    await prisma.webhookDelivery.update({
      where: { id: d.id },
      data: {
        attempts: { increment: 1 },
        statusCode: (e as { statusCode?: number }).statusCode ?? null,
        error: (e as Error).message.slice(0, 300),
        ...(final ? { status: "FAILED" } : {}),
      },
    });
    throw e;
  }
}

/** Channels an admin can add bots to: public ones and private ones they are in. */
export async function botChannelOptions(actor: Actor): Promise<{ id: string; name: string; private: boolean }[]> {
  assertCan(actor, "workspace.manage");
  const rows = await prisma.conversation.findMany({
    where: {
      workspaceId: actor.workspaceId,
      kind: "CHANNEL",
      archivedAt: null,
      OR: [{ visibility: "PUBLIC" }, { members: { some: { userId: actor.userId } } }],
    },
    select: { id: true, name: true, visibility: true },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => ({ id: r.id, name: r.name ?? "", private: r.visibility === "PRIVATE" }));
}
