import { type Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { type Actor, assertCan, can, scopeOf } from "./context";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { messageInclude, toMessageDTO } from "./message-dto";
import type { ConversationSummaryDTO, MessageDTO } from "./realtime-types";
import { dropFromCall } from "./calls";
import { appendAudit } from "./audit";

export { toMessageDTO } from "./message-dto";

type Tx = Prisma.TransactionClient;

export const MAX_GROUP_DM = 20;
export const MAX_CHANNEL_INVITE = 500;

// ───────────────────────── helpers ─────────────────────────

/** Allocates the next sequence number for a conversation (row lock serializes concurrent senders). */
export async function nextSeq(tx: Tx, conversationId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    UPDATE "conversations" SET "lastSeq" = "lastSeq" + 1, "lastMessageAt" = now(), "updatedAt" = now()
    WHERE "id" = ${conversationId}::uuid RETURNING "lastSeq"`;
  const seq = rows[0]?.lastSeq;
  if (seq === undefined) throw notFound("Conversation not found.");
  return seq;
}

/** Writes a system message ("Ali created the channel") inside a transaction and returns it. */
export async function appendSystemMessage(
  tx: Tx,
  conversationId: string,
  actorId: string,
  body: string,
  meta: Record<string, unknown> = {},
) {
  const seq = await nextSeq(tx, conversationId);
  const msg = await tx.message.create({
    data: {
      conversationId,
      seq,
      senderId: actorId,
      clientMsgId: `system:${seq}`,
      kind: "SYSTEM",
      body,
      meta: meta as Prisma.InputJsonValue,
    },
    include: messageInclude,
  });
  await tx.conversationMember.updateMany({
    where: { conversationId, userId: actorId, lastReadSeq: { lt: seq } },
    data: { lastReadSeq: seq, lastDeliveredSeq: seq },
  });
  return toMessageDTO(msg);
}

/**
 * Stamps something a person did in a conversation ("Ali pinned a message") into its timeline, with the time, and
 * sends it to everyone there. Stamps are not counted as unread and never notify.
 */
export async function stampActivity(
  conversationId: string,
  actorId: string,
  text: (name: string) => string,
  meta: Record<string, unknown>,
) {
  const name = await userName(actorId);
  const message = await prisma.$transaction((tx) => appendSystemMessage(tx, conversationId, actorId, text(name), meta));
  realtime().toConversation(conversationId, "message:new", message);
  return message;
}

async function assertActiveWorkspaceMembers(workspaceId: string, userIds: string[]) {
  if (userIds.length === 0) return;
  const count = await prisma.workspaceMember.count({
    where: { workspaceId, userId: { in: userIds }, status: "ACTIVE", user: { isActive: true } },
  });
  if (count !== userIds.length) throw invalid("Some of those people are not active members of this workspace.");
}

async function userName(userId: string) {
  return (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "Someone";
}

/** Loads a conversation the actor belongs to. Non-members get NOT_FOUND, so private conversations cannot be probed. */
export async function loadMembership(actor: Actor, conversationId: string) {
  if (!z.string().uuid().safeParse(conversationId).success) throw notFound("Conversation not found.");
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    include: { conversation: true },
  });
  if (!member || member.conversation.workspaceId !== actor.workspaceId) throw notFound("Conversation not found.");
  return member;
}

function isChannelAdmin(actor: Actor, member: { role: "ADMIN" | "MEMBER" }) {
  return member.role === "ADMIN" || can(actor, "member.manage") || can(actor, "channel.manage.any");
}

/**
 * A channel the actor belongs to, or any channel in the workspace for people who manage every channel (from the admin
 * console). `isMember` tells the two apart, so changes made from outside are written to the audit log.
 */
async function loadChannelAccess(actor: Actor, conversationId: string, notChannel = "This works only in channels.") {
  if (!z.string().uuid().safeParse(conversationId).success) throw notFound("Channel not found.");
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    include: { conversation: true },
  });
  if (member && member.conversation.workspaceId === actor.workspaceId) {
    if (member.conversation.kind !== "CHANNEL") throw invalid(notChannel);
    return { ...member, isMember: true };
  }
  if (can(actor, "channel.manage.any")) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, workspaceId: actor.workspaceId, kind: "CHANNEL" },
    });
    if (conversation) return { conversation, role: "ADMIN" as const, isMember: false };
  }
  throw notFound("Channel not found.");
}

/** Who may add people: channel admins always; in public channels, also members allowed to add people. */
function canAddPeople(actor: Actor, access: { role: "ADMIN" | "MEMBER"; conversation: { visibility: "PUBLIC" | "PRIVATE" } }) {
  if (isChannelAdmin(actor, access)) return true;
  return access.conversation.visibility === "PUBLIC" && can(actor, "channel.members.add");
}

async function auditChannel(
  actor: Actor,
  access: { isMember: boolean },
  conversationId: string,
  action: string,
  meta: Record<string, unknown>,
) {
  // Members' own changes show in the channel; changes made from the admin console are also audited.
  if (access.isMember) return;
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action,
      targetType: "conversation",
      targetId: conversationId,
      meta,
    }),
  );
}

// ───────────────────────── channels ─────────────────────────

export const channelInput = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Channel name is too short.")
    .max(80, "Channel name is too long.")
    .regex(/^[^#@<>]+$/, "Channel names cannot contain #, @, < or >."),
  purpose: z.string().trim().max(250, "Purpose is too long.").optional().default(""),
  visibility: z.enum(["PUBLIC", "PRIVATE"]).default("PUBLIC"),
  category: z.enum(["PROJECT", "DEPARTMENT", "INTEREST", "OTHER"]).default("OTHER"),
  isAnnouncement: z.boolean().default(false),
  memberIds: z.array(z.string().min(1)).max(MAX_CHANNEL_INVITE).default([]),
  /** Members who also become channel admins (they can add and remove people). */
  adminIds: z.array(z.string().min(1)).max(50).default([]),
  /** Only people who manage every channel may create one without joining it; it then needs another admin. */
  joinAsAdmin: z.boolean().default(true),
});
export type ChannelInput = z.input<typeof channelInput>;

async function assertChannelNameFree(workspaceId: string, name: string, exceptId?: string) {
  const clash = await prisma.conversation.findFirst({
    where: {
      workspaceId,
      kind: "CHANNEL",
      archivedAt: null,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw conflict("A channel with that name already exists.");
}

export async function createChannel(actor: Actor, input: ChannelInput) {
  const parsed = channelInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid channel.");
  const data = parsed.data;
  assertCan(actor, data.visibility === "PUBLIC" ? "channel.create.public" : "channel.create.private");
  if (data.isAnnouncement) assertCan(actor, "announcement.post");

  if (!data.joinAsAdmin) assertCan(actor, "channel.manage.any");
  const adminIds = new Set(data.adminIds.filter((id) => id !== actor.userId));
  const memberIds = [...new Set([...data.memberIds, ...adminIds].filter((id) => id !== actor.userId))];
  if (!data.joinAsAdmin && adminIds.size === 0) throw invalid("Choose at least one channel admin.");
  await assertActiveWorkspaceMembers(actor.workspaceId, memberIds);
  await assertChannelNameFree(actor.workspaceId, data.name);
  const creatorName = await userName(actor.userId);

  const conv = await prisma.$transaction(async (tx) => {
    const created = await tx.conversation.create({
      data: {
        workspaceId: actor.workspaceId,
        kind: "CHANNEL",
        name: data.name,
        purpose: data.purpose || null,
        visibility: data.visibility,
        category: data.category,
        isAnnouncement: data.isAnnouncement,
        createdById: actor.userId,
        members: {
          create: [
            ...(data.joinAsAdmin ? [{ userId: actor.userId, role: "ADMIN" as const }] : []),
            ...memberIds.map((userId) => ({ userId, role: adminIds.has(userId) ? ("ADMIN" as const) : ("MEMBER" as const) })),
          ],
        },
      },
    });
    await appendSystemMessage(tx, created.id, actor.userId, `${creatorName} created this channel.`, { type: "created" });
    if (!data.joinAsAdmin)
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "channel.created",
        targetType: "conversation",
        targetId: created.id,
        meta: { name: data.name, visibility: data.visibility, members: memberIds.length },
      });
    return created;
  });

  const everyone = data.joinAsAdmin ? [actor.userId, ...memberIds] : memberIds;
  realtime().joinConversation(everyone, conv.id);
  realtime().toUsers(everyone, "conversation:changed", { conversationId: conv.id });
  return conv;
}

export async function listJoinableChannels(actor: Actor) {
  const rows = await prisma.conversation.findMany({
    where: {
      workspaceId: actor.workspaceId,
      kind: "CHANNEL",
      visibility: "PUBLIC",
      archivedAt: null,
      members: { none: { userId: actor.userId } },
    },
    select: { id: true, name: true, purpose: true, category: true, isAnnouncement: true, _count: { select: { members: true } } },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => ({ ...r, memberCount: r._count.members }));
}

export async function joinChannel(actor: Actor, conversationId: string) {
  if (actor.role === "GUEST") throw forbidden("Guests can only be added to channels by a member.");
  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId: actor.workspaceId, kind: "CHANNEL", visibility: "PUBLIC", archivedAt: null },
  });
  if (!conv) throw notFound("Channel not found.");
  const name = await userName(actor.userId);
  const message = await prisma.$transaction(async (tx) => {
    const exists = await tx.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: actor.userId } },
    });
    if (exists) return null;
    await tx.conversationMember.create({ data: { conversationId, userId: actor.userId } });
    return appendSystemMessage(tx, conversationId, actor.userId, `${name} joined.`, { type: "joined" });
  });
  if (message) {
    realtime().joinConversation([actor.userId], conversationId);
    realtime().toConversation(conversationId, "message:new", message);
    realtime().toUsers([actor.userId], "conversation:changed", { conversationId });
  }
}

export async function addChannelMembers(actor: Actor, conversationId: string, userIds: string[]) {
  const me = await loadChannelAccess(
    actor,
    conversationId,
    "People can only be added to channels. Start a new group chat instead.",
  );
  const conv = me.conversation;
  if (conv.archivedAt) throw invalid("This channel is archived.");
  if (!canAddPeople(actor, me))
    throw forbidden(
      conv.visibility === "PRIVATE"
        ? "Only channel admins can add people to a private channel."
        : "You are not allowed to add people to channels.",
    );
  const ids = [...new Set(userIds)].slice(0, MAX_CHANNEL_INVITE);
  await assertActiveWorkspaceMembers(actor.workspaceId, ids);
  const existing = await prisma.conversationMember.findMany({
    where: { conversationId, userId: { in: ids } },
    select: { userId: true },
  });
  const fresh = ids.filter((id) => !existing.some((e) => e.userId === id));
  if (fresh.length === 0) return;
  const [actorName, users] = await Promise.all([
    userName(actor.userId),
    prisma.user.findMany({ where: { id: { in: fresh } }, select: { name: true } }),
  ]);
  const names = users.map((u) => u.name);
  const summary = names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} others`;
  const message = await prisma.$transaction(async (tx) => {
    await tx.conversationMember.createMany({ data: fresh.map((userId) => ({ conversationId, userId })), skipDuplicates: true });
    return appendSystemMessage(tx, conversationId, actor.userId, `${actorName} added ${summary}.`, {
      type: "added",
      userIds: fresh,
    });
  });
  realtime().joinConversation(fresh, conversationId);
  realtime().toConversation(conversationId, "message:new", message);
  realtime().toUsers(fresh, "conversation:changed", { conversationId });
  await auditChannel(actor, me, conversationId, "channel.members_added", { userIds: fresh });
}

export async function removeChannelMember(actor: Actor, conversationId: string, userId: string) {
  if (userId === actor.userId) return leaveConversation(actor, conversationId);
  const me = await loadChannelAccess(actor, conversationId, "Only channel members can be removed.");
  if (!isChannelAdmin(actor, me)) throw forbidden("Only channel admins can remove people.");
  const target = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
  if (!target) throw notFound("That person is not in this channel.");
  const [actorName, targetName] = await Promise.all([userName(actor.userId), userName(userId)]);
  const message = await prisma.$transaction(async (tx) => {
    await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId, userId } } });
    return appendSystemMessage(tx, conversationId, actor.userId, `${actorName} removed ${targetName}.`, {
      type: "removed",
      userId,
    });
  });
  realtime().leaveConversation([userId], conversationId);
  dropFromCall(conversationId, userId);
  realtime().toUsers([userId], "conversation:removed", { conversationId });
  realtime().toConversation(conversationId, "message:new", message);
  await auditChannel(actor, me, conversationId, "channel.member_removed", { userId });
}

export async function leaveConversation(actor: Actor, conversationId: string) {
  const me = await loadMembership(actor, conversationId);
  const conv = me.conversation;
  if (conv.kind === "DM" || conv.kind === "SELF") throw invalid("You cannot leave a direct message. Close it instead.");
  const name = await userName(actor.userId);
  const message = await prisma.$transaction(async (tx) => {
    await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId, userId: actor.userId } } });
    if (conv.kind === "CHANNEL" && me.role === "ADMIN") {
      const admins = await tx.conversationMember.count({ where: { conversationId, role: "ADMIN" } });
      if (admins === 0) {
        const next = await tx.conversationMember.findFirst({ where: { conversationId }, orderBy: { joinedAt: "asc" } });
        if (next) {
          await tx.conversationMember.update({
            where: { conversationId_userId: { conversationId, userId: next.userId } },
            data: { role: "ADMIN" },
          });
        }
      }
    }
    return appendSystemMessage(tx, conversationId, actor.userId, `${name} left.`, { type: "left" });
  });
  realtime().leaveConversation([actor.userId], conversationId);
  dropFromCall(conversationId, actor.userId);
  realtime().toUsers([actor.userId], "conversation:removed", { conversationId });
  realtime().toConversation(conversationId, "message:new", message);
}

export async function setChannelAdmin(actor: Actor, conversationId: string, userId: string, admin: boolean) {
  const me = await loadChannelAccess(actor, conversationId, "Only channels have admins.");
  if (!isChannelAdmin(actor, me)) throw forbidden("Only channel admins can change admins.");
  const target = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
  if (!target) throw notFound("That person is not in this channel.");
  if (!admin && target.role === "ADMIN") {
    const admins = await prisma.conversationMember.count({ where: { conversationId, role: "ADMIN" } });
    if (admins <= 1) throw invalid("A channel needs at least one admin.");
  }
  await prisma.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { role: admin ? "ADMIN" : "MEMBER" },
  });
  if (admin !== (target.role === "ADMIN")) {
    const targetName = await userName(userId);
    await stampActivity(
      conversationId,
      actor.userId,
      (n) => (admin ? `${n} made ${targetName} a channel admin.` : `${n} removed ${targetName} as a channel admin.`),
      { type: admin ? "admin_added" : "admin_removed", userId },
    );
  }
  realtime().toConversation(conversationId, "conversation:changed", { conversationId });
  await auditChannel(actor, me, conversationId, "channel.admin_changed", { userId, admin });
}

export const channelUpdateInput = channelInput.pick({ name: true, purpose: true }).partial();

export async function updateChannel(actor: Actor, conversationId: string, input: z.input<typeof channelUpdateInput>) {
  const parsed = channelUpdateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid channel.");
  const me = await loadMembership(actor, conversationId);
  const conv = me.conversation;
  if (conv.kind !== "CHANNEL") throw invalid("Only channels can be renamed.");
  if (conv.archivedAt) throw invalid("This channel is archived.");
  if (!isChannelAdmin(actor, me)) throw forbidden("Only channel admins can edit the channel.");
  const { name, purpose } = parsed.data;
  if (name !== undefined && name !== conv.name) await assertChannelNameFree(actor.workspaceId, name, conv.id);
  const actorName = await userName(actor.userId);
  const messages = await prisma.$transaction(async (tx) => {
    const out: MessageDTO[] = [];
    await tx.conversation.update({
      where: { id: conversationId },
      data: { ...(name !== undefined ? { name } : {}), ...(purpose !== undefined ? { purpose: purpose || null } : {}) },
    });
    if (name !== undefined && name !== conv.name) {
      out.push(
        await appendSystemMessage(tx, conversationId, actor.userId, `${actorName} renamed the channel to ${name}.`, {
          type: "renamed",
        }),
      );
    }
    if (purpose !== undefined && (purpose || null) !== conv.purpose) {
      out.push(
        await appendSystemMessage(
          tx,
          conversationId,
          actor.userId,
          purpose ? `${actorName} set the purpose: ${purpose}` : `${actorName} cleared the purpose.`,
          { type: "purpose" },
        ),
      );
    }
    return out;
  });
  for (const m of messages) realtime().toConversation(conversationId, "message:new", m);
  realtime().toConversation(conversationId, "conversation:changed", { conversationId });
}

// ───────────────────────── icon and colour ─────────────────────────

/** Name colours a channel or group can use; the web app maps each key to a readable shade in both themes. */
export const CONVERSATION_COLORS = ["teal", "blue", "indigo", "violet", "pink", "red", "orange", "amber", "green"] as const;
export type ConversationColor = (typeof CONVERSATION_COLORS)[number];

/** Business icons a channel or group can use (the web app draws each one as a line icon), with their names. */
export const CONVERSATION_ICONS = {
  briefcase: "Briefcase",
  building: "Office",
  headset: "Headset",
  phone: "Phone",
  megaphone: "Announcements",
  users: "Team",
  handshake: "Deals",
  target: "Targets",
  chart: "Reports",
  trending: "Growth",
  dollar: "Finance",
  wallet: "Payroll",
  receipt: "Billing",
  shield: "Compliance",
  scale: "Legal",
  heart: "Health",
  clipboard: "Tasks",
  calendar: "Schedule",
  clock: "Shifts",
  file: "Documents",
  mail: "Email",
  laptop: "IT",
  wrench: "Support",
  graduation: "Training",
  award: "Recognition",
  globe: "Global",
  rocket: "Launch",
  star: "Priority",
} as const;
export type ConversationIcon = keyof typeof CONVERSATION_ICONS;
const ICON_KEYS = Object.keys(CONVERSATION_ICONS) as [ConversationIcon, ...ConversationIcon[]];

export const appearanceInput = z
  .object({
    icon: z.enum(ICON_KEYS, { message: "Choose one of the listed icons." }).nullable().optional(),
    color: z.enum(CONVERSATION_COLORS).nullable().optional(),
  })
  .strict();

/**
 * Sets the icon and name colour of a channel (channel admins) or group chat (any member). Everyone in the chat
 * sees the change, stamped in the timeline with who made it.
 */
export async function setConversationAppearance(actor: Actor, conversationId: string, input: unknown) {
  const parsed = appearanceInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid icon or colour.");
  const me = await loadMembership(actor, conversationId);
  const conv = me.conversation;
  if (conv.kind !== "CHANNEL" && conv.kind !== "GROUP") throw invalid("Only channels and group chats have an icon and colour.");
  if (conv.archivedAt) throw invalid("This channel is archived.");
  if (conv.kind === "CHANNEL" && !isChannelAdmin(actor, me))
    throw forbidden("Only channel admins can change the icon or colour.");
  const icon = parsed.data.icon === undefined ? conv.icon : parsed.data.icon;
  const color = parsed.data.color === undefined ? conv.color : parsed.data.color;
  if (icon === conv.icon && color === conv.color) return;
  const what = conv.kind === "CHANNEL" ? "channel" : "group";
  const actorName = await userName(actor.userId);
  const messages = await prisma.$transaction(async (tx) => {
    await tx.conversation.update({ where: { id: conversationId }, data: { icon, color } });
    const out: MessageDTO[] = [];
    if (icon !== conv.icon) {
      const body = icon
        ? `${actorName} set the ${what} icon to ${CONVERSATION_ICONS[icon as ConversationIcon]}.`
        : `${actorName} removed the ${what} icon.`;
      out.push(await appendSystemMessage(tx, conversationId, actor.userId, body, { type: "icon", icon }));
    }
    if (color !== conv.color) {
      const body = color ? `${actorName} changed the ${what} colour to ${color}.` : `${actorName} reset the ${what} colour.`;
      out.push(await appendSystemMessage(tx, conversationId, actor.userId, body, { type: "color", color }));
    }
    return out;
  });
  for (const m of messages) realtime().toConversation(conversationId, "message:new", m);
  realtime().toConversation(conversationId, "conversation:changed", { conversationId });
}

export async function setChannelArchived(actor: Actor, conversationId: string, archived: boolean) {
  const me = await loadChannelAccess(actor, conversationId, "Only channels can be archived.");
  if (!isChannelAdmin(actor, me)) throw forbidden("Only channel admins can archive the channel.");
  if (!archived && me.conversation.name) await assertChannelNameFree(actor.workspaceId, me.conversation.name, conversationId);
  const actorName = await userName(actor.userId);
  const message = await prisma.$transaction(async (tx) => {
    const msg = await appendSystemMessage(
      tx,
      conversationId,
      actor.userId,
      archived ? `${actorName} archived this channel.` : `${actorName} unarchived this channel.`,
      { type: archived ? "archived" : "unarchived" },
    );
    await tx.conversation.update({ where: { id: conversationId }, data: { archivedAt: archived ? new Date() : null } });
    return msg;
  });
  realtime().toConversation(conversationId, "message:new", message);
  realtime().toConversation(conversationId, "conversation:changed", { conversationId });
  await auditChannel(actor, me, conversationId, archived ? "channel.archived" : "channel.unarchived", {});
}

// ───────────────────────── direct messages ─────────────────────────

/**
 * Opens (or reuses) the direct conversation with exactly these people.
 * No one else → "message myself"; one person → DM; several → group chat.
 */
export async function openDirectConversation(actor: Actor, userIds: string[]) {
  const others = [...new Set(userIds.filter((id) => id && id !== actor.userId))];
  if (others.length > MAX_GROUP_DM - 1)
    throw invalid(`Group chats can have at most ${MAX_GROUP_DM} people. Create a channel instead.`);
  if (others.length > 0) {
    assertCan(actor, "dm.start");
    if (others.length > 1) assertCan(actor, "group.create");
    await assertActiveWorkspaceMembers(actor.workspaceId, others);
    if (scopeOf(actor, "dm.start") === "assigned") {
      // Guests may only message people they already share a channel with.
      const shared = await prisma.conversationMember.findMany({
        where: {
          userId: { in: others },
          conversation: { workspaceId: actor.workspaceId, kind: "CHANNEL", members: { some: { userId: actor.userId } } },
        },
        select: { userId: true },
        distinct: ["userId"],
      });
      if (shared.length !== others.length) throw forbidden("Guests can only message people who share a channel with them.");
    }
  }
  const participants = [actor.userId, ...others].sort();
  const kind = others.length === 0 ? "SELF" : others.length === 1 ? "DM" : "GROUP";
  const dmKey = `${kind}:${participants.join(",")}`;

  let conv = await prisma.conversation.findUnique({ where: { workspaceId_dmKey: { workspaceId: actor.workspaceId, dmKey } } });
  let created = false;
  if (!conv) {
    try {
      conv = await prisma.conversation.create({
        data: {
          workspaceId: actor.workspaceId,
          kind,
          dmKey,
          visibility: "PRIVATE",
          createdById: actor.userId,
          members: { create: participants.map((userId) => ({ userId })) },
        },
      });
      created = true;
    } catch (e) {
      // Someone opened the same conversation at the same moment: reuse theirs.
      if ((e as { code?: string }).code !== "P2002") throw e;
      conv = await prisma.conversation.findUniqueOrThrow({
        where: { workspaceId_dmKey: { workspaceId: actor.workspaceId, dmKey } },
      });
    }
  }
  await prisma.conversationMember.updateMany({
    where: { conversationId: conv.id, userId: actor.userId, hiddenAt: { not: null } },
    data: { hiddenAt: null },
  });
  if (created) realtime().joinConversation(participants, conv.id);
  realtime().toUsers([actor.userId], "conversation:changed", { conversationId: conv.id });
  return conv;
}

/** Removes a DM from the sidebar until a new message arrives. */
export async function hideConversation(actor: Actor, conversationId: string) {
  const me = await loadMembership(actor, conversationId);
  if (me.conversation.kind === "CHANNEL") throw invalid("Leave the channel instead.");
  await prisma.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    data: { hiddenAt: new Date(), pinnedAt: null },
  });
  realtime().toUsers([actor.userId], "conversation:removed", { conversationId });
}

export async function setConversationPinned(actor: Actor, conversationId: string, pinned: boolean) {
  await loadMembership(actor, conversationId);
  await prisma.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId: actor.userId } },
    data: { pinnedAt: pinned ? new Date() : null },
  });
  realtime().toUsers([actor.userId], "conversation:changed", { conversationId });
}

// ───────────────────────── reading ─────────────────────────

const summaryInclude = (userId: string) =>
  ({
    conversation: {
      include: {
        _count: { select: { members: true } },
        members: {
          where: { userId: { not: userId } },
          take: MAX_GROUP_DM,
          include: { user: { select: { id: true, name: true, image: true } } },
        },
        messages: {
          where: { parentId: null },
          orderBy: { seq: "desc" },
          take: 1,
          include: { sender: { select: { name: true } } },
        },
      },
    },
  }) satisfies Prisma.ConversationMemberInclude;

type MemberWithSummary = Prisma.ConversationMemberGetPayload<{ include: ReturnType<typeof summaryInclude> }>;

type Counts = Map<string, { unread: number; mentions: number }>;

/**
 * Unread counts per conversation for one user: top-level text messages after their read position that
 * someone else sent. Thread replies and system messages are not counted. `mentions` counts the ones
 * that mention the user, @channel or @all.
 */
async function unreadCounts(userId: string, workspaceId: string, conversationId?: string): Promise<Counts> {
  const rows = await prisma.$queryRaw<{ id: string; unread: bigint; mentions: bigint }[]>`
    SELECT cm."conversationId"::text AS id,
      COUNT(m."id") AS unread,
      COUNT(m."id") FILTER (WHERE EXISTS (
        SELECT 1 FROM "mentions" mn
        WHERE mn."messageId" = m."id" AND (mn."userId" = ${userId} OR mn."kind" IN ('CHANNEL', 'ALL'))
      )) AS mentions
    FROM "conversation_members" cm
    JOIN "conversations" c ON c."id" = cm."conversationId"
    LEFT JOIN "messages" m ON m."conversationId" = cm."conversationId"
      AND m."seq" > cm."lastReadSeq" AND m."parentId" IS NULL AND m."deletedAt" IS NULL
      AND m."kind" IN ('TEXT', 'POLL') AND m."senderId" IS DISTINCT FROM cm."userId"
    WHERE cm."userId" = ${userId} AND c."workspaceId" = ${workspaceId}::uuid
      AND (${conversationId ?? null}::uuid IS NULL OR cm."conversationId" = ${conversationId ?? null}::uuid)
    GROUP BY cm."conversationId"`;
  return new Map(rows.map((r) => [r.id, { unread: Number(r.unread), mentions: Number(r.mentions) }]));
}

function toSummary(row: MemberWithSummary, actorName: string, counts: Counts): ConversationSummaryDTO {
  const c = row.conversation;
  const participants = c.kind === "CHANNEL" ? [] : c.members.map((m) => m.user);
  const name =
    c.kind === "CHANNEL"
      ? (c.name ?? "channel")
      : c.kind === "SELF"
        ? `${actorName} (you)`
        : participants.map((p) => p.name).join(", ");
  const last = c.messages[0];
  return {
    id: c.id,
    kind: c.kind,
    name,
    visibility: c.visibility,
    isAnnouncement: c.isAnnouncement,
    purpose: c.purpose,
    icon: c.icon && c.icon in CONVERSATION_ICONS ? (c.icon as ConversationIcon) : null,
    color: (CONVERSATION_COLORS as readonly string[]).includes(c.color ?? "") ? (c.color as ConversationColor) : null,
    category: c.category,
    memberCount: c._count.members,
    participants,
    lastSeq: c.lastSeq,
    lastReadSeq: row.lastReadSeq,
    unread: counts.get(c.id)?.unread ?? 0,
    mentions: counts.get(c.id)?.mentions ?? 0,
    pinned: row.pinnedAt !== null,
    myRole: row.role,
    notifyLevel: row.notifyLevel,
    mutedUntil: row.mutedUntil?.toISOString() ?? null,
    archived: c.archivedAt !== null,
    restrictDownload: c.restrictDownload,
    restrictForward: c.restrictForward,
    retentionDays: c.retentionDays,
    lastMessage: last
      ? {
          body: last.deletedAt ? "" : last.body,
          senderId: last.senderId,
          senderName: last.sender?.name ?? null,
          createdAt: last.createdAt.toISOString(),
          system: last.kind === "SYSTEM",
          deleted: last.deletedAt !== null,
        }
      : null,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
  };
}

/** Sidebar list: every conversation the actor belongs to, newest activity first. Hidden DMs reappear on new messages. */
export async function listMyConversations(actor: Actor): Promise<ConversationSummaryDTO[]> {
  const [rows, actorName, counts] = await Promise.all([
    prisma.conversationMember.findMany({
      where: { userId: actor.userId, conversation: { workspaceId: actor.workspaceId } },
      include: summaryInclude(actor.userId),
    }),
    userName(actor.userId),
    unreadCounts(actor.userId, actor.workspaceId),
  ]);
  return rows
    .filter((r) => !r.hiddenAt || (r.conversation.lastMessageAt && r.conversation.lastMessageAt > r.hiddenAt))
    .map((r) => toSummary(r, actorName, counts))
    .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
}

export async function getConversationSummary(actor: Actor, conversationId: string): Promise<ConversationSummaryDTO> {
  await loadMembership(actor, conversationId);
  const [row, actorName, counts] = await Promise.all([
    prisma.conversationMember.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId, userId: actor.userId } },
      include: summaryInclude(actor.userId),
    }),
    userName(actor.userId),
    unreadCounts(actor.userId, actor.workspaceId, conversationId),
  ]);
  return toSummary(row, actorName, counts);
}

export async function listConversationMembers(actor: Actor, conversationId: string) {
  // People who manage every channel can see a channel's members from the admin console without joining it.
  await loadMembership(actor, conversationId).catch((e) =>
    can(actor, "channel.manage.any") ? loadChannelAccess(actor, conversationId) : Promise.reject(e),
  );
  const rows = await prisma.conversationMember.findMany({
    where: { conversationId },
    include: { user: { select: { id: true, name: true, image: true, email: true } } },
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
  });
  return rows.map((r) => ({
    userId: r.user.id,
    name: r.user.name,
    email: r.user.email,
    image: r.user.image,
    role: r.role,
    lastReadSeq: r.lastReadSeq,
    lastDeliveredSeq: r.lastDeliveredSeq,
  }));
}

/** Ids of every conversation the user belongs to in workspaces where they are active (for socket room joins). */
export async function listConversationIdsForUser(userId: string, onlyWorkspaceIds?: string[]): Promise<string[]> {
  const rows = await prisma.conversationMember.findMany({
    where: {
      userId,
      conversation: {
        workspace: { members: { some: { userId, status: "ACTIVE" } } },
        ...(onlyWorkspaceIds ? { workspaceId: { in: onlyWorkspaceIds } } : {}),
      },
    },
    select: { conversationId: true },
  });
  return rows.map((r) => r.conversationId);
}

/** Unread message totals per active workspace, for the workspace switcher badges (same rules as `unreadCounts`). */
export async function unreadTotalsForUser(userId: string): Promise<Record<string, number>> {
  const rows = await prisma.$queryRaw<{ slug: string; unread: bigint }[]>`
    SELECT w."slug", COUNT(m."id") AS unread
    FROM "conversation_members" cm
    JOIN "conversations" c ON c."id" = cm."conversationId"
    JOIN "workspaces" w ON w."id" = c."workspaceId"
    JOIN "workspace_members" wm ON wm."workspaceId" = w."id" AND wm."userId" = cm."userId" AND wm."status" = 'ACTIVE'
    LEFT JOIN "messages" m ON m."conversationId" = cm."conversationId"
      AND m."seq" > cm."lastReadSeq" AND m."parentId" IS NULL AND m."deletedAt" IS NULL
      AND m."kind" IN ('TEXT', 'POLL') AND m."senderId" IS DISTINCT FROM cm."userId"
    WHERE cm."userId" = ${userId}
      AND (cm."hiddenAt" IS NULL OR c."lastMessageAt" > cm."hiddenAt")
      -- Muted and silenced chats do not add to the workspace badge.
      AND (cm."mutedUntil" IS NULL OR cm."mutedUntil" <= now()) AND cm."notifyLevel" <> 'NONE'
    GROUP BY w."slug"`;
  return Object.fromEntries(rows.map((r) => [r.slug, Number(r.unread)]));
}

// ───────────────────────── admin console ─────────────────────────

export interface AdminChannelDTO {
  id: string;
  name: string;
  purpose: string | null;
  visibility: "PUBLIC" | "PRIVATE";
  category: string | null;
  isAnnouncement: boolean;
  archived: boolean;
  memberCount: number;
  adminNames: string[];
  createdBy: string | null;
  createdAt: string;
  isMember: boolean;
}

/** Every channel and private group in the workspace, for people who manage them all. Never includes messages. */
export async function adminListChannels(actor: Actor): Promise<AdminChannelDTO[]> {
  assertCan(actor, "channel.manage.any");
  const rows = await prisma.conversation.findMany({
    where: { workspaceId: actor.workspaceId, kind: "CHANNEL" },
    select: {
      id: true,
      name: true,
      purpose: true,
      visibility: true,
      category: true,
      isAnnouncement: true,
      archivedAt: true,
      createdAt: true,
      createdBy: { select: { name: true } },
      members: {
        where: { OR: [{ role: "ADMIN" }, { userId: actor.userId }] },
        select: { userId: true, role: true, user: { select: { name: true } } },
      },
      _count: { select: { members: true } },
    },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name ?? "",
    purpose: r.purpose,
    visibility: r.visibility,
    category: r.category,
    isAnnouncement: r.isAnnouncement,
    archived: !!r.archivedAt,
    memberCount: r._count.members,
    adminNames: r.members.filter((m) => m.role === "ADMIN").map((m) => m.user.name),
    createdBy: r.createdBy?.name ?? null,
    createdAt: r.createdAt.toISOString(),
    isMember: r.members.some((m) => m.userId === actor.userId),
  }));
}
