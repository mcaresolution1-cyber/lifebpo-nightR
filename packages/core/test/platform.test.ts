import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  acceptPendingInvites,
  changeMemberRole,
  createInvite,
  listAllWorkspaces,
  listMembers,
  loadActor,
  loadTechActor,
  loadTechAdmin,
  setUpTechAdmin,
  techCreateWorkspace,
  techDeleteWorkspace,
  techInviteSuperAdmin,
  techRevokeSuperAdminInvite,
  techSetSuperAdmin,
  techWorkspaceDetail,
} from "../src/index";
import { addMember, makeTechAdmin, makeUser, makeWorkspace } from "./helpers";

const slug = () => `ws-${randomUUID().slice(0, 8)}`;

describe("Tech Administration", () => {
  it("is one account outside every workspace; anyone else gets NOT_FOUND", async () => {
    const { ws, owner } = await makeWorkspace();
    await expect(loadTechAdmin(owner.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(loadTechActor(owner.id, ws.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const tech = await makeTechAdmin();
    // Not a member: loading it as one fails, and it is in no people list.
    await expect(loadActor(tech.userId, ws.slug)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const actor = await loadTechActor(tech.userId, ws.slug);
    expect(actor).toMatchObject({ role: "OWNER", tech: true, workspaceId: ws.id });
    expect((await listMembers(actor)).some((m) => m.userId === tech.userId)).toBe(false);
    // A deactivated account loses it at once.
    await prisma.user.update({ where: { id: tech.userId }, data: { isActive: false } });
    await expect(loadTechAdmin(tech.userId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("creates any number of workspaces with a Super Admin invite, lists and deletes them, all audited", async () => {
    const tech = await makeTechAdmin();
    const bossEmail = `boss-${randomUUID().slice(0, 6)}@acme.test`;
    const a = await techCreateWorkspace(tech, {
      name: "Life BPO Karachi",
      slug: slug(),
      superAdminEmail: bossEmail.toUpperCase(),
    });
    const b = await techCreateWorkspace(tech, { name: "Life BPO Lahore", slug: slug() });
    expect(a.invite).toMatchObject({ email: bossEmail });
    expect(b.invite).toBeNull();
    await expect(techCreateWorkspace(tech, { name: "Again", slug: a.workspace.slug })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(techCreateWorkspace(tech, { name: "Bad", slug: slug(), superAdminEmail: "nope" })).rejects.toMatchObject({
      code: "INVALID",
    });

    const rows = await listAllWorkspaces(tech);
    const row = rows.find((r) => r.id === a.workspace.id)!;
    expect(row).toMatchObject({ members: 0, superAdmins: [], pendingSuperAdmins: [bossEmail] });
    expect(rows.some((r) => r.id === b.workspace.id)).toBe(true);

    // The invited person signs up and becomes the workspace's Super Admin.
    const boss = await prisma.user.create({ data: { id: randomUUID(), name: "Boss", email: bossEmail } });
    await acceptPendingInvites(boss.id, boss.email);
    const m = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: a.workspace.id, userId: boss.id } },
    });
    expect(m.role).toBe("OWNER");

    await expect(techDeleteWorkspace(tech, b.workspace.slug, "wrong")).rejects.toThrow();
    await techDeleteWorkspace(tech, b.workspace.slug, b.workspace.slug);
    expect(await prisma.workspace.findUnique({ where: { id: b.workspace.id } })).toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { workspaceId: null, action: "workspace.deleted", targetId: b.workspace.id },
    });
    expect(audit.actorId).toBe(tech.userId);
    expect(
      await prisma.auditLog.count({ where: { workspaceId: a.workspace.id, actorId: tech.userId, action: "workspace.created" } }),
    ).toBe(1);
  });

  it("appoints and removes Super Admins, which no workspace Super Admin can do", async () => {
    const tech = await makeTechAdmin();
    const { ws, ownerActor } = await makeWorkspace();
    const admin = await addMember(ws.id, ws.slug, "ADMIN");
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    await expect(changeMemberRole(ownerActor, admin.user.id, "OWNER")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createInvite(ownerActor, { email: "x@acme.test", role: "OWNER" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    await techSetSuperAdmin(tech, ws.slug, admin.user.id, true);
    let detail = await techWorkspaceDetail(tech, ws.slug);
    expect(detail.superAdmins.map((s) => s.userId).sort()).toEqual([ownerActor.userId, admin.user.id].sort());
    expect(detail.others.map((o) => o.userId)).toEqual([agent.user.id]);
    await techSetSuperAdmin(tech, ws.slug, admin.user.id, false);
    detail = await techWorkspaceDetail(tech, ws.slug);
    expect(detail.superAdmins.map((s) => s.userId)).toEqual([ownerActor.userId]);
    expect(detail.others.find((o) => o.userId === admin.user.id)!.role).toBe("ADMIN");

    // In the workspace's own Admin console, the Tech Administration may also give the Super Admin role.
    const actor = await loadTechActor(tech.userId, ws.slug);
    await changeMemberRole(actor, agent.user.id, "OWNER");
    await changeMemberRole(actor, agent.user.id, "AGENT");
    const invite = await createInvite(actor, { email: "second-boss@acme.test", role: "OWNER" });
    expect(invite.role).toBe("OWNER");

    await expect(techInviteSuperAdmin(tech, ws.slug, admin.user.email)).rejects.toMatchObject({ code: "CONFLICT" });
    const inv = await techInviteSuperAdmin(tech, ws.slug, "third-boss@acme.test");
    detail = await techWorkspaceDetail(tech, ws.slug);
    const pending = detail.pendingSuperAdmins.find((p) => p.email === inv.email)!;
    await techRevokeSuperAdminInvite(tech, ws.slug, pending.id);
    expect((await techWorkspaceDetail(tech, ws.slug)).pendingSuperAdmins.some((p) => p.email === inv.email)).toBe(false);

    const changes = await prisma.auditLog.findMany({
      where: { workspaceId: ws.id, actorId: tech.userId, action: "member.role_changed" },
    });
    expect(changes.length).toBe(4);
  });

  it("works past the workspace's IP allowlist, which could otherwise lock it out", async () => {
    const tech = await makeTechAdmin();
    const { ws } = await makeWorkspace();
    await prisma.workspace.update({ where: { id: ws.id }, data: { ipAllowlist: ["10.0.0.0/8"] } });
    await expect(loadTechActor(tech.userId, ws.slug, "203.0.113.9")).resolves.toMatchObject({ tech: true });
  });

  it("is set up with a one-time set-password link; a second account is refused unless replacing", async () => {
    await prisma.user.updateMany({ where: { isTechAdmin: true }, data: { isTechAdmin: false } });
    const email = `tech-${randomUUID().slice(0, 6)}@lifebpo.test`;
    const first = await setUpTechAdmin({ email });
    expect(first.created).toBe(true);
    const v = await prisma.verification.findFirstOrThrow({ where: { identifier: `reset-password:${first.token}` } });
    expect(v.value).toBe(first.userId);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: first.userId } });
    expect(user).toMatchObject({ isTechAdmin: true, emailVerified: true, name: "Tech Administration" });
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(0);

    // Running it again re-issues the link: the old one stops working.
    const again = await setUpTechAdmin({ email });
    expect(again.created).toBe(false);
    expect(await prisma.verification.count({ where: { identifier: `reset-password:${first.token}` } })).toBe(0);

    const other = await makeUser("Someone", "lifebpo.test");
    await expect(setUpTechAdmin({ email: other.email })).rejects.toMatchObject({ code: "CONFLICT" });
    await setUpTechAdmin({ email: other.email, replace: true });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: first.userId } })).isTechAdmin).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).isTechAdmin).toBe(true);
    expect(await prisma.auditLog.count({ where: { workspaceId: null, action: "tech_admin.set_up", targetId: other.id } })).toBe(
      1,
    );
  });
});
