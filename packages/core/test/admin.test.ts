import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  acceptPendingInvites,
  addTeamMembers,
  auditCsv,
  checkAuditChain,
  createChannel,
  createTeam,
  deleteMessage,
  describeDevice,
  findSensitive,
  forwardMessage,
  getAnalytics,
  getPermissionMatrix,
  headcountCsv,
  importInvites,
  setMemberJobTags,
  JOB_TITLES,
  ipAllowed,
  listAuditEvents,
  listHeadcount,
  listMySessions,
  listTeams,
  loadActor,
  parseCsv,
  previewImport,
  revokeMySessions,
  runRetention,
  sendMessage,
  setConversationRestrictions,
  setIpAllowlist,
  setPermission,
  setWorkspaceRetention,
  updateMemberProfile,
} from "../src/index";
import { addMember, makeUser, makeWorkspace } from "./helpers";

const send = (actor: Parameters<typeof sendMessage>[0], conversationId: string, body: string) =>
  sendMessage(actor, { conversationId, clientMsgId: randomUUID(), body });

describe("sensitive data detection", () => {
  it("finds card numbers (Luhn-checked), CNICs and SSNs", () => {
    expect(findSensitive("card 4111 1111 1111 1111 exp 12/29")).toEqual(["card"]);
    expect(findSensitive("4111-1111-1111-1112")).toEqual([]); // fails the check digit
    expect(findSensitive("CNIC 35202-1234567-1 please verify")).toEqual(["cnic"]);
    expect(findSensitive("ssn 123-45-6789")).toEqual(["ssn"]);
    expect(findSensitive("call me on 0300-1234567 or ext 2041")).toEqual([]);
    expect(findSensitive("order 0000000000000000")).toEqual([]);
  });
});

describe("network allowlist", () => {
  it("matches addresses and ranges, IPv4 and IPv6", () => {
    expect(ipAllowed("1.2.3.4", [])).toBe(true);
    expect(ipAllowed("203.0.113.7", ["203.0.113.0/24"])).toBe(true);
    expect(ipAllowed("::ffff:203.0.113.7", ["203.0.113.0/24"])).toBe(true);
    expect(ipAllowed("198.51.100.1", ["203.0.113.0/24", "10.0.0.5"])).toBe(false);
    expect(ipAllowed("2001:db8::1", ["2001:db8::/32"])).toBe(true);
    expect(ipAllowed(null, ["10.0.0.0/8"])).toBe(false);
  });

  it("blocks members outside the list (not the Owner) and refuses a list that locks out its author", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const { user: admin } = await addMember(ws.id, ws.slug, "ADMIN");
    const adminActor = await loadActor(admin.id, ws.slug, "198.51.100.9");
    await expect(setIpAllowlist(adminActor, ["203.0.113.0/24"])).rejects.toThrow(/lock you out/);
    await expect(setIpAllowlist(adminActor, ["not-an-ip"])).rejects.toThrow(/not an IP/);
    await setIpAllowlist(adminActor, ["203.0.113.0/24", "198.51.100.9"]);
    await setIpAllowlist({ ...ownerActor, ip: "1.1.1.1" }, ["203.0.113.0/24"]);
    await expect(loadActor(admin.id, ws.slug, "198.51.100.9")).rejects.toThrow(/network is not allowed/);
    await expect(loadActor(admin.id, ws.slug, "203.0.113.50")).resolves.toBeTruthy();
    await expect(loadActor(ownerActor.userId, ws.slug, "8.8.8.8")).resolves.toBeTruthy();
  });
});

describe("teams, headcount and scoped access", () => {
  it("an HOD sees and moderates only their departments", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const hod = await addMember(ws.id, ws.slug, "HOD");
    const inDept = await addMember(ws.id, ws.slug, "AGENT");
    const outside = await addMember(ws.id, ws.slug, "AGENT");
    const sales = await createTeam(ownerActor, { kind: "DEPARTMENT", name: "Sales" });
    await expect(createTeam(ownerActor, { kind: "DEPARTMENT", name: "Sales" })).rejects.toThrow(/already exists/);
    await addTeamMembers(ownerActor, sales.id, [hod.user.id, inDept.user.id]);
    expect((await listTeams(ownerActor)).find((t) => t.id === sales.id)?.members).toHaveLength(2);

    const rows = await listHeadcount(hod.actor);
    expect(rows.map((r) => r.userId).sort()).toEqual([hod.user.id, inDept.user.id].sort());
    expect(rows.find((r) => r.userId === inDept.user.id)?.departments).toEqual(["Sales"]);
    await expect(listHeadcount(inDept.actor)).rejects.toThrow();

    await updateMemberProfile(ownerActor, inDept.user.id, { location: "WFH", extension: "2041", joinedOn: "2025-03-01" });
    const csv = await headcountCsv(hod.actor);
    expect(csv).toContain("Work from home");
    expect(csv).toContain('"2041"');
    expect(csv).not.toContain(outside.user.email);
    const exported = await listAuditEvents(ownerActor, { action: "headcount.exported" });
    expect(exported.events[0]?.actorId).toBe(hod.user.id);

    // Moderation reaches people in the HOD's department only.
    const ch = await createChannel(ownerActor, {
      name: `floor-${randomUUID().slice(0, 6)}`,
      memberIds: [hod.user.id, inDept.user.id, outside.user.id],
    });
    const a = await send(inDept.actor, ch.id, "from my team");
    const b = await send(outside.actor, ch.id, "from elsewhere");
    await expect(deleteMessage(hod.actor, a.id)).resolves.toMatchObject({ deletedAt: expect.any(String) });
    await expect(deleteMessage(hod.actor, b.id)).rejects.toThrow(/own messages/);
  });
});

describe("permission matrix", () => {
  it("overrides and resets permissions, within the editor's reach", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const admin = await addMember(ws.id, ws.slug, "ADMIN");
    await expect(setPermission(admin.actor, { role: "AGENT", permission: "mention.all", allowed: true })).rejects.toThrow();
    await setPermission(ownerActor, { role: "AGENT", permission: "mention.all", allowed: true });
    let matrix = await getPermissionMatrix(ownerActor);
    expect(matrix.find((r) => r.permission === "mention.all")?.cells.AGENT).toMatchObject({ scope: "all", overridden: true });
    await setPermission(ownerActor, { role: "AGENT", permission: "mention.all", allowed: null });
    matrix = await getPermissionMatrix(ownerActor);
    expect(matrix.find((r) => r.permission === "mention.all")?.cells.AGENT).toMatchObject({ scope: "none", overridden: false });
    // The Owner can never lose permission management.
    await expect(
      setPermission(ownerActor, { role: "OWNER", permission: "permissions.manage", allowed: false }),
    ).rejects.toThrow();
    expect(matrix.find((r) => r.permission === "permissions.manage")?.cells.OWNER.editable).toBe(false);
    // Delegated: an admin given permissions.manage can edit roles below theirs, not their own.
    await setPermission(ownerActor, { role: "ADMIN", permission: "permissions.manage", allowed: true });
    const admin2 = await loadActor(admin.user.id, ws.slug);
    await setPermission(admin2, { role: "AGENT", permission: "channel.create.public", allowed: true });
    await expect(setPermission(admin2, { role: "ADMIN", permission: "data.export", allowed: false })).rejects.toThrow();
  });
});

describe("job titles", () => {
  it("are limited to Closer, Verifier, Writing Agent and QA", async () => {
    expect(JOB_TITLES).toEqual(["Closer", "Verifier", "Writing Agent", "QA"]);
    const { ws, ownerActor } = await makeWorkspace();
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    await setMemberJobTags(ownerActor, agent.user.id, ["  writing   agent "]);
    const titles = async () =>
      (
        await prisma.workspaceMember.findUniqueOrThrow({
          where: { workspaceId_userId: { workspaceId: ws.id, userId: agent.user.id } },
        })
      ).jobTags;
    expect(await titles()).toEqual(["Writing Agent"]);
    await setMemberJobTags(ownerActor, agent.user.id, ["qa", "QA"]);
    expect(await titles()).toEqual(["QA"]);
    await expect(setMemberJobTags(ownerActor, agent.user.id, ["Fronter"])).rejects.toThrow(/must be one of/);
    expect(await titles()).toEqual(["QA"]);
    await setMemberJobTags(ownerActor, agent.user.id, []);
    expect(await titles()).toEqual([]);
  });

  it("are checked in bulk imports too", async () => {
    const { ownerActor } = await makeWorkspace();
    const csv = [
      "Email,Role,Job titles",
      `a-${randomUUID().slice(0, 8)}@acme.test,Agent,verifier`,
      `b-${randomUUID().slice(0, 8)}@acme.test,Agent,Validator`,
    ].join("\n");
    const preview = await previewImport(ownerActor, csv);
    expect(preview[0]!.error).toBeNull();
    expect(preview[1]!.error).toMatch(/must be one of/);
  });
});

describe("bulk import", () => {
  it("previews rows, invites the valid ones and applies their profile on joining", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const existing = await addMember(ws.id, ws.slug, "AGENT");
    const fresh = `new-${randomUUID().slice(0, 8)}@acme.test`;
    const csv = [
      "Email,Role,Location,Extension,Job titles,Department,Campaign,Joined on",
      `${fresh},Team Lead,WFH,3301,Closer; Verifier,Sales,"Solar, US",2025-02-03`,
      `${existing.user.email},Agent,,,,,,`,
      "someone@gmail.com,Agent,,,,,,",
      `boss-${randomUUID().slice(0, 6)}@acme.test,Owner,,,,,,`,
      `x-${randomUUID().slice(0, 6)}@acme.test,Agent,Moon,,,,,`,
    ].join("\n");
    const preview = await previewImport(ownerActor, csv);
    expect(preview.map((r) => r.error)).toEqual([
      null,
      "Already a member.",
      "Not a company email address.",
      "You cannot invite people as Super Admin.",
      'Location must be "Office" or "WFH".',
    ]);
    const { invites, skipped } = await importInvites(ownerActor, csv);
    expect(invites.map((i) => i.email)).toEqual([fresh]);
    expect(skipped).toHaveLength(4);

    const user = await prisma.user.create({ data: { id: randomUUID(), name: "New Lead", email: fresh } });
    await acceptPendingInvites(user.id, fresh);
    const member = await prisma.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: ws.id, userId: user.id } },
    });
    expect(member).toMatchObject({ role: "TEAM_LEAD", location: "WFH", extension: "3301", jobTags: ["Closer", "Verifier"] });
    expect(member.joinedOn.toISOString().slice(0, 10)).toBe("2025-02-03");
    const teams = (await listTeams(ownerActor)).filter((t) => t.members.some((m) => m.userId === user.id));
    expect(teams.map((t) => `${t.kind}:${t.name}`).sort()).toEqual(["CAMPAIGN:Solar, US", "DEPARTMENT:Sales"]);
  });

  it("parses quoted CSV", () => {
    expect(parseCsv('a,"b ""q"", c"\r\n\r\n1,2\n')).toEqual([
      ["a", 'b "q", c'],
      ["1", "2"],
    ]);
  });
});

describe("channel restrictions and retention", () => {
  it("blocks forwarding out of a restricted channel", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    const ch = await createChannel(ownerActor, { name: `vault-${randomUUID().slice(0, 6)}`, memberIds: [agent.user.id] });
    const other = await createChannel(ownerActor, { name: `open-${randomUUID().slice(0, 6)}`, memberIds: [agent.user.id] });
    const m = await send(ownerActor, ch.id, "client list attached");
    await expect(setConversationRestrictions(agent.actor, ch.id, { restrictForward: true })).rejects.toThrow(/channel admins/);
    await setConversationRestrictions(ownerActor, ch.id, { restrictForward: true, restrictDownload: true });
    await expect(
      forwardMessage(agent.actor, { messageId: m.id, conversationIds: [other.id], clientMsgId: randomUUID() }),
    ).rejects.toThrow(/Forwarding is turned off/);
    await expect(setConversationRestrictions(ownerActor, ch.id, { retentionDays: 2 })).rejects.toThrow(/at least 7/);
  });

  it("deletes old messages but keeps threads that are still active", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const ch = await createChannel(ownerActor, { name: `ret-${randomUUID().slice(0, 6)}`, memberIds: [] });
    const old = await send(ownerActor, ch.id, "old news");
    const oldThread = await send(ownerActor, ch.id, "old question");
    const reply = await sendMessage(ownerActor, {
      conversationId: ch.id,
      clientMsgId: randomUUID(),
      body: "new answer",
      parentId: oldThread.id,
    });
    const recent = await send(ownerActor, ch.id, "today");
    const longAgo = new Date(Date.now() - 40 * 86_400_000);
    await prisma.message.updateMany({ where: { id: { in: [old.id, oldThread.id] } }, data: { createdAt: longAgo } });
    await setWorkspaceRetention(ownerActor, 30);

    await runRetention();
    const left = new Set(
      (await prisma.message.findMany({ where: { conversationId: ch.id }, select: { id: true } })).map((m) => m.id),
    );
    expect(left.has(old.id)).toBe(false);
    for (const kept of [oldThread.id, reply.id, recent.id]) expect(left.has(kept)).toBe(true);
    const log = await listAuditEvents(ownerActor, { action: "retention." });
    expect(log.events[0]?.meta).toMatchObject({ messages: 1, days: 30 });
  });
});

describe("analytics, audit and sessions", () => {
  it("counts activity and to-do completion", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    const ch = await createChannel(ownerActor, { name: `stats-${randomUUID().slice(0, 6)}`, memberIds: [agent.user.id] });
    await send(ownerActor, ch.id, "one");
    await send(agent.actor, ch.id, "two");
    await send(agent.actor, ch.id, "three");
    const a = await getAnalytics(ownerActor, 7);
    expect(a.daily).toHaveLength(7);
    expect(a.totals).toMatchObject({ messages: 3, activeUsers: 2 });
    expect(a.daily.at(-1)).toMatchObject({ messages: 3, activeUsers: 2 });
    expect(a.topChannels[0]).toMatchObject({ id: ch.id, messages: 3 });
    await expect(getAnalytics(agent.actor, 7)).rejects.toThrow();
    await expect(getAnalytics(ownerActor, 12)).rejects.toThrow(/7, 30 or 90/);
  });

  it("pages, exports and verifies the audit log", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    for (let i = 0; i < 3; i++) await createTeam(ownerActor, { kind: "CAMPAIGN", name: `C${i}` });
    const first = await listAuditEvents(ownerActor, { action: "team.", limit: 2 });
    expect(first.events).toHaveLength(2);
    expect(first.hasMore).toBe(true);
    const second = await listAuditEvents(ownerActor, { action: "team.", limit: 2, before: first.events[1]!.id });
    expect(second.events).toHaveLength(1);
    const csv = await auditCsv(ownerActor, { action: "team." });
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(4);
    expect(await checkAuditChain(ownerActor)).toMatchObject({ intact: true });
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    await expect(listAuditEvents(agent.actor, {})).rejects.toThrow();
  });

  it("lists and revokes my devices", async () => {
    const user = await makeUser();
    const mk = (ua: string) =>
      prisma.session.create({
        data: {
          id: randomUUID(),
          token: randomUUID(),
          userId: user.id,
          userAgent: ua,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    const here = await mk("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36");
    const phone = await mk("Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36");
    await mk("Mozilla/5.0 (Macintosh; Mac OS X 14_0) Version/17.0 Safari/605.1.15");
    const list = await listMySessions(user.id, here.id);
    expect(list).toHaveLength(3);
    expect(list.find((s) => s.current)?.device).toBe("Chrome on Windows");
    expect(describeDevice(phone.userAgent)).toBe("Chrome on Android");
    await expect(revokeMySessions(user.id, here.id, { sessionId: here.id })).rejects.toThrow();
    await revokeMySessions(user.id, here.id, { sessionId: phone.id });
    expect(await listMySessions(user.id, here.id)).toHaveLength(2);
    await revokeMySessions(user.id, here.id, { others: true });
    expect((await listMySessions(user.id, here.id)).map((s) => s.id)).toEqual([here.id]);
  });
});
