import { prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { isCompanyEmail, normalizeEmail } from "./email-policy";
import { conflict, forbidden, invalid } from "./errors";
import { INVITE_TTL_DAYS } from "./invites";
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
