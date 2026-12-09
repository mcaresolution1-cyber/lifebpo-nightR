import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { forbidden, invalid } from "./errors";
import { realtime } from "./events";
import { loadMembership } from "./conversations";
import { ipAllowed, parseEntry } from "./network";

// ───────────────────────── IP allowlist ─────────────────────────

const allowlistInput = z
  .array(z.string().trim().min(1))
  .max(50, "At most 50 entries.")
  .transform((l) => [...new Set(l)]);

export async function setIpAllowlist(actor: Actor, entries: unknown) {
  assertCan(actor, "workspace.manage");
  const parsed = allowlistInput.safeParse(entries);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid list.");
  const bad = parsed.data.find((e) => !parseEntry(e));
  if (bad) throw invalid(`"${bad}" is not an IP address or range (for example 203.0.113.0/24).`);
  // Don't let an admin lock themselves out with the list they are saving.
  if (actor.role !== "OWNER" && !ipAllowed(actor.ip, parsed.data))
    throw invalid("Your current address is not on the list, so saving it would lock you out. Add it first.");
  await prisma.$transaction(async (tx) => {
    await tx.workspace.update({ where: { id: actor.workspaceId }, data: { ipAllowlist: parsed.data } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "security.ip_allowlist_changed",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: { entries: parsed.data },
    });
  });
}

// ───────────────────────── retention ─────────────────────────

/** Retention can't be shorter than a week, so a typo can't wipe recent history. */
export const MIN_RETENTION_DAYS = 7;
const retentionInput = z
  .number()
  .int()
  .min(MIN_RETENTION_DAYS, `Keep messages for at least ${MIN_RETENTION_DAYS} days.`)
  .max(3650)
  .nullable();

export async function setWorkspaceRetention(actor: Actor, days: unknown) {
  assertCan(actor, "audit.view");
  assertCan(actor, "workspace.manage");
  const parsed = retentionInput.safeParse(days);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid retention.");
  await prisma.$transaction(async (tx) => {
    const before = await tx.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { retentionDays: true } });
    await tx.workspace.update({ where: { id: actor.workspaceId }, data: { retentionDays: parsed.data } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "security.retention_changed",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: { from: before.retentionDays, to: parsed.data },
    });
  });
}

export async function getSecuritySettings(actor: Actor) {
  assertCan(actor, "workspace.manage");
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: actor.workspaceId },
    select: { retentionDays: true, ipAllowlist: true },
  });
  const channels = await prisma.conversation.findMany({
    where: {
      workspaceId: actor.workspaceId,
      OR: [{ retentionDays: { not: null } }, { restrictDownload: true }, { restrictForward: true }],
    },
    select: { id: true, name: true, kind: true, retentionDays: true, restrictDownload: true, restrictForward: true },
    orderBy: { name: "asc" },
  });
  return { ...ws, currentIp: actor.ip ?? null, channels };
}

// ───────────────────────── per-channel restrictions ─────────────────────────

const restrictionsInput = z.object({
  restrictDownload: z.boolean().optional(),
  restrictForward: z.boolean().optional(),
  retentionDays: retentionInput.optional(),
});

/** Channel admins and workspace managers can restrict downloads and forwarding, and set the channel's retention. */
export async function setConversationRestrictions(actor: Actor, conversationId: string, input: unknown) {
  const parsed = restrictionsInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid settings.");
  const me = await loadMembership(actor, conversationId);
  if (me.conversation.kind !== "CHANNEL") throw invalid("Only channels have these settings.");
  if (me.role !== "ADMIN" && !can(actor, "workspace.manage")) throw forbidden("Only channel admins can change this.");
  if (parsed.data.retentionDays !== undefined && !can(actor, "audit.view"))
    throw forbidden("Only workspace admins can set retention.");
  const before = me.conversation;
  await prisma.$transaction(async (tx) => {
    await tx.conversation.update({ where: { id: conversationId }, data: parsed.data });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "channel.restrictions_changed",
      targetType: "conversation",
      targetId: conversationId,
      ip: actor.ip,
      meta: {
        from: {
          restrictDownload: before.restrictDownload,
          restrictForward: before.restrictForward,
          retentionDays: before.retentionDays,
        },
        to: parsed.data,
      },
    });
  });
  realtime().toConversation(conversationId, "conversation:changed", { conversationId });
}
