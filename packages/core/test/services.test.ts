import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  acceptPendingInvites,
  bootstrapWorkspace,
  changeMemberRole,
  createInvite,
  createWorkspace,
  deleteWorkspace,
  findUsableInvite,
  hasPendingInviteFor,
  listMembers,
  loadActor,
  resetMemberSessions,
  revokeInvite,
  setMemberActive,
  verifyAuditChain,
} from "../src/index";
import { addMember, makeUser, makeWorkspace } from "./helpers";

describe("invites", () => {
  it("invites a company email and the invitee joins on account creation", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const invite = await createInvite(ownerActor, { email: "New.Agent@ACME.test", role: "AGENT" });
    expect(invite.email).toBe("new.agent@acme.test");
    expect(await hasPendingInviteFor("new.agent@acme.test")).toBe(true);
    expect((await findUsableInvite(invite.token))?.workspace.slug).toBe(ws.slug);

    const stored = await prisma.invite.findUniqueOrThrow({ where: { id: invite.id } });
    expect(stored.tokenHash).not.toBe(invite.token);

    const user = await prisma.user.create({ data: { id: crypto.randomUUID(), name: "New", email: "new.agent@acme.test" } });
    expect(await acceptPendingInvites(user.id, user.email)).toEqual([ws.slug]);
    const actor = await loadActor(user.id, ws.slug);
    expect(actor.role).toBe("AGENT");
    expect(await findUsableInvite(invite.token)).toBeNull();
    expect(await acceptPendingInvites(user.id, user.email)).toEqual([]);
  });

  it("rejects non-company emails", async () => {
    const { ownerActor } = await makeWorkspace();
    await expect(createInvite(ownerActor, { email: "someone@gmail.com" })).rejects.toMatchObject({ code: "INVALID" });
  });

  it("enforces who may invite and to which role", async () => {
    const { ws } = await makeWorkspace();
    const { actor: agent } = await addMember(ws.id, ws.slug, "AGENT");
    const { actor: manager } = await addMember(ws.id, ws.slug, "MANAGER");
    await expect(createInvite(agent, { email: "a1@acme.test" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvite(manager, { email: "a2@acme.test", role: "HOD" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvite(manager, { email: "a3@acme.test", role: "GUEST" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvite(manager, { email: "a4@acme.test", role: "AGENT" })).resolves.toBeTruthy();
  });

  it("re-inviting revokes the older token, and revoked invites cannot be used", async () => {
    const { ownerActor } = await makeWorkspace();
    const first = await createInvite(ownerActor, { email: "twice@acme.test" });
    const second = await createInvite(ownerActor, { email: "twice@acme.test" });
    expect(await findUsableInvite(first.token)).toBeNull();
    expect(await findUsableInvite(second.token)).not.toBeNull();
    await revokeInvite(ownerActor, second.id);
    expect(await findUsableInvite(second.token)).toBeNull();
  });

  it("does not accept expired invites", async () => {
    const { ownerActor } = await makeWorkspace();
    const invite = await createInvite(ownerActor, { email: "late@acme.test" });
    await prisma.invite.update({ where: { id: invite.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await findUsableInvite(invite.token)).toBeNull();
    const user = await makeUser("Late");
    expect(await acceptPendingInvites(user.id, "late@acme.test")).toEqual([]);
  });
});

describe("workspaces and members", () => {
  it("hides workspaces from non-members", async () => {
    const { ws } = await makeWorkspace();
    const outsider = await makeUser("Outsider");
    await expect(loadActor(outsider.id, ws.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("only lets owners create more workspaces", async () => {
    const { owner } = await makeWorkspace();
    const other = await makeUser("Agent");
    await expect(createWorkspace(other.id, { name: "Nope", slug: `nope-${other.id.slice(0, 6)}` })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(createWorkspace(owner.id, { name: "Second", slug: `second-${owner.id.slice(0, 6)}` })).resolves.toBeTruthy();
  });

  it("lets only the owner delete a workspace, confirmed by its URL; people keep their accounts", async () => {
    const { ws, owner, ownerActor } = await makeWorkspace();
    const { user: admin, actor: adminActor } = await addMember(ws.id, ws.slug, "ADMIN");
    await expect(deleteWorkspace(adminActor, ws.slug)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteWorkspace(ownerActor, "wrong-slug")).rejects.toMatchObject({ code: "INVALID" });
    await expect(deleteWorkspace(ownerActor, ` ${ws.slug.toUpperCase()} `)).resolves.toEqual({ slug: ws.slug });
    expect(await prisma.workspace.findUnique({ where: { id: ws.id } })).toBeNull();
    expect(await prisma.workspaceMember.count({ where: { workspaceId: ws.id } })).toBe(0);
    expect(await prisma.user.count({ where: { id: { in: [owner.id, admin.id] } } })).toBe(2);
    await expect(loadActor(owner.id, ws.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("deactivation blocks access immediately and reactivation restores it", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const { user } = await addMember(ws.id, ws.slug, "AGENT");
    await setMemberActive(ownerActor, user.id, false);
    await expect(loadActor(user.id, ws.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listMembers(ownerActor)).some((m) => m.userId === user.id)).toBe(false);
    await setMemberActive(ownerActor, user.id, true);
    await expect(loadActor(user.id, ws.slug)).resolves.toBeTruthy();
  });

  it("admins cannot manage owners or promote to their own level", async () => {
    const { ws, owner } = await makeWorkspace();
    const { actor: admin } = await addMember(ws.id, ws.slug, "ADMIN");
    const { user: agent } = await addMember(ws.id, ws.slug, "AGENT");
    await expect(setMemberActive(admin, owner.id, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(changeMemberRole(admin, agent.id, "ADMIN")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await changeMemberRole(admin, agent.id, "TEAM_LEAD");
    expect((await loadActor(agent.id, ws.slug)).role).toBe("TEAM_LEAD");
  });

  it("resets sessions", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const { user } = await addMember(ws.id, ws.slug, "AGENT");
    await prisma.session.create({
      data: { id: crypto.randomUUID(), token: crypto.randomUUID(), userId: user.id, expiresAt: new Date(Date.now() + 60_000) },
    });
    await resetMemberSessions(ownerActor, user.id);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("audit log", () => {
  it("chains entries and stays verifiable", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    await createInvite(ownerActor, { email: "chain1@acme.test" });
    await createInvite(ownerActor, { email: "chain2@acme.test" });
    const rows = await prisma.auditLog.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["workspace.created", "invite.created", "invite.created"]);
    expect(rows[1]?.prevHash).toBe(rows[0]?.hash);
    expect(await verifyAuditChain(ws.id)).toBeNull();
  });

  it("rejects updates and deletes at the database level", async () => {
    const { ws } = await makeWorkspace();
    const row = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id } });
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
  });
});

describe("bootstrap", () => {
  it("creates a workspace and an owner invite that grants OWNER on signup", async () => {
    const slug = `boot-${crypto.randomUUID().slice(0, 8)}`;
    const { workspace, token } = await bootstrapWorkspace({ name: "Boot", slug, ownerEmail: "Boss@acme.test" });
    expect((await findUsableInvite(token))?.role).toBe("OWNER");
    const boss = await prisma.user.create({ data: { id: crypto.randomUUID(), name: "Boss", email: "boss@acme.test" } });
    await acceptPendingInvites(boss.id, boss.email);
    expect((await loadActor(boss.id, slug)).role).toBe("OWNER");
    expect(await verifyAuditChain(workspace.id)).toBeNull();
  });

  it("refuses owner emails outside the company domains", async () => {
    await expect(bootstrapWorkspace({ name: "X", slug: "x-bad", ownerEmail: "boss@gmail.com" })).rejects.toMatchObject({
      code: "INVALID",
    });
  });
});
