import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { isCompanyEmail, normalizeEmail } from "./email-policy";
import { conflict, forbidden, invalid } from "./errors";
import { INVITE_TTL_DAYS } from "./invites";
import { getStorage } from "./files/storage";
import { generateToken, hashToken } from "./tokens";

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Use at least 2 characters.")
  .max(40, "Use at most 40 characters.")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens.");

export const workspaceInput = z.object({
  name: z.string().trim().min(2, "Name is too short.").max(60, "Name is too long."),
  slug: slugSchema,
});

/**
 * Creates a workspace with `userId` as its Owner. Allowed when the user already owns a workspace
 * (company owners adding locations or brands), or via the bootstrap script for the very first one.
 */
export async function createWorkspace(
  userId: string,
  input: z.input<typeof workspaceInput>,
  opts: { bootstrap?: boolean; ip?: string | null } = {},
) {
  const parsed = workspaceInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid workspace.");
  if (!opts.bootstrap) {
    const owns = await prisma.workspaceMember.count({ where: { userId, role: "OWNER", status: "ACTIVE" } });
    if (owns === 0) throw forbidden("Only workspace owners can create new workspaces.");
  }
  const taken = await prisma.workspace.findUnique({ where: { slug: parsed.data.slug } });
  if (taken) throw conflict("That workspace URL is taken.");

  return prisma.$transaction(async (tx) => {
    const ws = await tx.workspace.create({ data: { name: parsed.data.name, slug: parsed.data.slug } });
    await tx.workspaceMember.create({ data: { workspaceId: ws.id, userId, role: "OWNER" } });
    await appendAudit(tx, {
      workspaceId: ws.id,
      actorId: userId,
      action: "workspace.created",
      targetType: "workspace",
      targetId: ws.id,
      ip: opts.ip,
      meta: { name: ws.name, slug: ws.slug },
    });
    return ws;
  });
}

export async function listMyWorkspaces(userId: string) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId, status: "ACTIVE" },
    include: { workspace: { select: { id: true, name: true, slug: true, logoUrl: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ ...r.workspace, role: r.role }));
}

export async function renameWorkspace(actor: Actor, name: string) {
  assertCan(actor, "workspace.manage");
  const parsed = workspaceInput.shape.name.safeParse(name);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid name.");
  return prisma.$transaction(async (tx) => {
    const ws = await tx.workspace.update({ where: { id: actor.workspaceId }, data: { name: parsed.data } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "workspace.renamed",
      targetType: "workspace",
      targetId: ws.id,
      ip: actor.ip,
      meta: { name: ws.name },
    });
    return ws;
  });
}

/**
 * Deletes the actor's workspace and everything in it: members, channels, messages, files, CRM records, attendance
 * and its audit log (a global audit entry records the deletion). Only the Owner can do it, and only by typing the workspace URL (its slug) to confirm. People's
 * accounts stay, so they keep any other workspace they belong to. Stored files are removed after the database rows.
 */
export async function deleteWorkspace(actor: Actor, confirmSlug: string) {
  if (actor.role !== "OWNER") throw forbidden("Only the workspace owner can delete the workspace.");
  const ws = await prisma.workspace.findUnique({
    where: { id: actor.workspaceId },
    select: { id: true, slug: true, name: true },
  });
  if (!ws) throw invalid("This workspace no longer exists.");
  if (confirmSlug.trim().toLowerCase() !== ws.slug) throw invalid(`Type ${ws.slug} to confirm.`);

  const [attachments, samples, leads] = await Promise.all([
    prisma.attachment.findMany({
      where: { conversation: { workspaceId: ws.id } },
      select: { storageKey: true, thumbKey: true },
    }),
    prisma.activitySample.findMany({ where: { workspaceId: ws.id }, select: { fileKey: true } }),
    prisma.lead.findMany({ where: { workspaceId: ws.id, dncKey: { not: null } }, select: { dncKey: true } }),
  ]);
  await prisma.$transaction(async (tx) => {
    await tx.workspace.delete({ where: { id: ws.id } });
    // The workspace's own log goes with it; this entry in the global log (no workspace) records who deleted it.
    await appendAudit(tx, {
      workspaceId: null,
      actorId: actor.userId,
      action: "workspace.deleted",
      targetType: "workspace",
      targetId: ws.id,
      ip: actor.ip,
      meta: { name: ws.name, slug: ws.slug },
    });
  });

  const storage = getStorage();
  if (storage) {
    const keys = [
      ...attachments.flatMap((a) => [a.storageKey, a.thumbKey]),
      ...samples.map((s) => s.fileKey),
      ...leads.map((l) => l.dncKey),
    ].filter((k): k is string => !!k);
    for (const key of keys) await storage.delete(key).catch(() => {});
  }
  return { slug: ws.slug };
}

/**
 * First-run setup: creates a workspace with no members and an OWNER invite for `ownerEmail`.
 * The owner then signs up with the invite link. Used by `pnpm bootstrap:owner`.
 */
export async function bootstrapWorkspace(input: z.input<typeof workspaceInput> & { ownerEmail: string }) {
  const parsed = workspaceInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid workspace.");
  const email = normalizeEmail(input.ownerEmail);
  if (!isCompanyEmail(email)) throw invalid(`${email} is not on an allowed company domain (ALLOWED_EMAIL_DOMAINS).`);
  if (await prisma.workspace.findUnique({ where: { slug: parsed.data.slug } })) throw conflict("That workspace URL is taken.");

  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  const ws = await prisma.$transaction(async (tx) => {
    const created = await tx.workspace.create({ data: parsed.data });
    const invite = await tx.invite.create({
      data: { workspaceId: created.id, email, role: "OWNER", tokenHash: hashToken(token), expiresAt },
    });
    await appendAudit(tx, {
      workspaceId: created.id,
      actorId: null,
      action: "workspace.bootstrapped",
      targetType: "invite",
      targetId: invite.id,
      meta: { name: created.name, slug: created.slug, ownerEmail: email },
    });
    return created;
  });
  return { workspace: ws, token, expiresAt };
}
