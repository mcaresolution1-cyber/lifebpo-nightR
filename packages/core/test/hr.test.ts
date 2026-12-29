import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  archiveShift,
  assertNotShiftLocked,
  attendanceBoard,
  can,
  canAssignRole,
  changeMemberRole,
  checkIn,
  checkOut,
  getPermissionMatrix,
  hasCrmAccess,
  loadActor,
  overrideShiftLock,
  resolveApprovers,
  runShiftNotices,
  saveShift,
  setPermission,
  setRoster,
  ShiftLockedError,
  shiftGate,
  shiftLock,
  updateMonitoringPolicy,
  zonedInstant,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

const TZ = "Asia/Karachi";
// A day far enough ahead that roster edits count as "from today onwards".
const DAY = "2027-06-14";
const at = (minute: number) => zonedInstant(TZ, DAY, minute);
const NINE = 9 * 60;
const FIVE_PM = 17 * 60;

const audits = (workspaceId: string, action: string) => prisma.auditLog.findMany({ where: { workspaceId, action } });
const policy = (over: Record<string, unknown> = {}) => ({
  enabled: false,
  captureMinutes: 10,
  idleMinutes: 5,
  retentionDays: 30,
  rawAccessLeads: false,
  rawAccessAdmins: false,
  monitoredRoles: ["AGENT", "TEAM_LEAD"],
  ...over,
});

async function setup() {
  const { ws, owner, ownerActor } = await makeWorkspace();
  const people = {
    admin: await addMember(ws.id, ws.slug, "ADMIN"),
    hr: await addMember(ws.id, ws.slug, "HR"),
    hod: await addMember(ws.id, ws.slug, "HOD"),
    manager: await addMember(ws.id, ws.slug, "MANAGER"),
    lead: await addMember(ws.id, ws.slug, "TEAM_LEAD"),
    agent: await addMember(ws.id, ws.slug, "AGENT"),
  };
  return { ws, owner, ownerActor, ...people };
}

describe("HR role", () => {
  it("ranks below Owner and Admin, and only they can make someone HR (audited)", async () => {
    const { ws, ownerActor, admin, hr, hod, agent } = await setup();
    expect(canAssignRole("ADMIN", "HR")).toBe(true);
    expect(canAssignRole("HOD", "HR")).toBe(false);
    expect(canAssignRole("HR", "HR")).toBe(false);
    await expect(changeMemberRole(hr.actor, agent.user.id, "HR")).rejects.toThrow();
    await expect(changeMemberRole(hod.actor, agent.user.id, "HR")).rejects.toThrow();
    await changeMemberRole(admin.actor, agent.user.id, "HR");
    expect((await loadActor(agent.user.id, ws.slug)).role).toBe("HR");
    const log = await audits(ws.id, "member.role_changed");
    expect(log.some((a) => a.actorId === admin.user.id && (a.meta as { to: string }).to === "HR")).toBe(true);
    // Even with member.manage granted, HR cannot hand out HR.
    await setPermission(ownerActor, { role: "HR", permission: "member.manage", allowed: true });
    await expect(changeMemberRole(await loadActor(hr.user.id, ws.slug), hod.user.id, "HR")).rejects.toThrow();
  });

  it("has narrow defaults from the matrix: shifts and monitoring, not CRM, permissions, security or approvals", async () => {
    const { ws, ownerActor, hr } = await setup();
    expect(can(hr.actor, "attendance.manage")).toBe(true);
    expect(can(hr.actor, "monitoring.manage")).toBe(true);
    expect(can(hr.actor, "shift.lock.override")).toBe(true);
    for (const p of ["permissions.manage", "workspace.manage", "member.manage", "audit.view", "analytics.view"] as const)
      expect(can(hr.actor, p)).toBe(false);
    await expect(getPermissionMatrix(hr.actor)).rejects.toThrow();
    expect(await hasCrmAccess(hr.actor)).toBe(false);
    // "Manager or above" approval steps do not include HR.
    const requester = await addMember(ws.id, ws.slug, "AGENT");
    const approvers = await resolveApprovers(
      { kind: "role", role: "MANAGER", name: "Manager" },
      { workspaceId: ws.id, requesterId: requester.user.id },
    );
    expect(approvers.ids).not.toContain(hr.user.id);
    // The matrix is where HR's abilities live: a grant widens them, a revoke narrows them.
    await setPermission(ownerActor, { role: "HR", permission: "audit.view", allowed: true });
    expect(can(await loadActor(hr.user.id, ws.slug), "audit.view")).toBe(true);
    await setPermission(ownerActor, { role: "HR", permission: "monitoring.manage", allowed: false });
    await expect(updateMonitoringPolicy(await loadActor(hr.user.id, ws.slug), policy())).rejects.toThrow(/cannot change/);
  });

  it("manages shifts and the roster for everyone below Admin, never Owner or Admin (all audited)", async () => {
    const { ws, owner, ownerActor, admin, hr, hod, manager, lead, agent } = await setup();
    const shift = await saveShift(hr.actor, null, {
      name: `Day-${randomUUID().slice(0, 4)}`,
      startMinute: NINE,
      endMinute: FIVE_PM,
    });
    await saveShift(hr.actor, shift.id, { name: shift.name, startMinute: NINE, endMinute: FIVE_PM, graceMinutes: 20 });
    const line = [hod, manager, lead, agent].map((p) => p.user.id);
    const res = await setRoster(hr.actor, { userIds: line, shiftId: shift.id, from: DAY, to: DAY });
    expect(res.changed).toBe(4);
    expect((await audits(ws.id, "shift.created")).map((a) => a.actorId)).toContain(hr.user.id);
    expect((await audits(ws.id, "shift.updated")).map((a) => a.actorId)).toContain(hr.user.id);
    expect((await audits(ws.id, "roster.updated")).map((a) => a.actorId)).toContain(hr.user.id);

    await expect(setRoster(hr.actor, { userIds: [admin.user.id], shiftId: shift.id, from: DAY, to: DAY })).rejects.toThrow(
      /Super Admin or Admin/,
    );
    await expect(setRoster(hr.actor, { userIds: [owner.id], shiftId: null, from: DAY, to: DAY })).rejects.toThrow(
      /Super Admin or Admin/,
    );
    // A shift an Admin works stays theirs to change.
    const adminShift = await saveShift(ownerActor, null, {
      name: `Exec-${randomUUID().slice(0, 4)}`,
      startMinute: 600,
      endMinute: 1080,
    });
    await setRoster(ownerActor, { userIds: [admin.user.id], shiftId: adminShift.id, from: DAY, to: DAY });
    await expect(
      saveShift(hr.actor, adminShift.id, { name: adminShift.name, startMinute: 660, endMinute: 1080 }),
    ).rejects.toThrow(/Super Admin or Admin/);
    await expect(archiveShift(hr.actor, adminShift.id)).rejects.toThrow(/Super Admin or Admin/);
    // The Team board for HR leaves Owners and Admins out.
    const board = await attendanceBoard(hr.actor, { day: DAY }, at(NINE + 1));
    expect(board.rows.map((r) => r.userId).sort()).toEqual([...line].sort());
  });

  it("configures monitoring for the roles below Admin, not Admins' (audited)", async () => {
    const { ws, ownerActor, admin, hr } = await setup();
    await updateMonitoringPolicy(hr.actor, policy({ monitoredRoles: ["AGENT", "TEAM_LEAD", "MANAGER"], idleMinutes: 7 }));
    expect((await audits(ws.id, "monitoring.policy_changed")).map((a) => a.actorId)).toContain(hr.user.id);
    await expect(updateMonitoringPolicy(hr.actor, policy({ monitoredRoles: ["AGENT", "ADMIN"] }))).rejects.toThrow(
      /Super Admin or Admin/,
    );
    await expect(updateMonitoringPolicy(hr.actor, policy({ monitoredRoles: ["AGENT", "HR"] }))).rejects.toThrow(
      /Super Admin or Admin/,
    );
    await expect(updateMonitoringPolicy(hr.actor, policy({ rawAccessAdmins: true }))).rejects.toThrow(/Super Admin or Admin/);
    // Owner and Admin override anything HR set.
    await updateMonitoringPolicy(admin.actor, policy({ monitoredRoles: ["AGENT", "ADMIN"], rawAccessAdmins: true }));
    await updateMonitoringPolicy(ownerActor, policy({ monitoredRoles: ["AGENT"] }));
    // With Admins monitored, HR can still change everything else as long as it leaves that alone.
    await updateMonitoringPolicy(admin.actor, policy({ monitoredRoles: ["AGENT", "ADMIN"] }));
    await updateMonitoringPolicy(hr.actor, policy({ monitoredRoles: ["AGENT", "ADMIN", "TEAM_LEAD"], retentionDays: 14 }));
  });
});

describe("check-in reminders", () => {
  it("prompts at shift start, escalates after the grace time, and stops once checked in", async () => {
    const { ws, ownerActor, admin, hr, agent, lead } = await setup();
    const shift = await saveShift(hr.actor, null, {
      name: `Morning-${randomUUID().slice(0, 4)}`,
      startMinute: NINE,
      endMinute: FIVE_PM,
      graceMinutes: 15,
    });
    await setRoster(hr.actor, { userIds: [agent.user.id, lead.user.id], shiftId: shift.id, from: DAY, to: DAY });
    await setRoster(ownerActor, { userIds: [admin.user.id], shiftId: shift.id, from: DAY, to: DAY });
    const notices = async () =>
      (await prisma.shiftNotice.findMany({ where: { workspaceId: ws.id } })).map((n) => `${n.userId}:${n.kind}`).sort();

    // Not before the shift starts.
    await runShiftNotices({}, at(NINE - 1));
    expect(await notices()).toEqual([]);
    expect((await shiftGate(agent.actor, at(NINE - 1))).checkIn).toBeNull();

    // At shift start: once each, never for the Admin.
    await runShiftNotices({}, at(NINE));
    await runShiftNotices({}, at(NINE + 1));
    expect(await notices()).toEqual([`${agent.user.id}:check_in`, `${lead.user.id}:check_in`].sort());
    const gate = await shiftGate(agent.actor, at(NINE + 1));
    expect(gate.checkIn).toMatchObject({ late: false, shiftName: shift.name });
    expect((await shiftGate(admin.actor, at(NINE + 1))).checkIn).toBeNull();
    const board = await attendanceBoard(hr.actor, { day: DAY }, at(NINE + 1));
    expect(
      board.rows
        .filter((r) => r.flags.includes("not_checked_in"))
        .map((r) => r.userId)
        .sort(),
    ).toEqual([agent.user.id, lead.user.id].sort());

    // The lead checks in: gone from the "not checked in" list, no more reminders.
    await checkIn(lead.actor, at(NINE + 5));
    expect((await shiftGate(lead.actor, at(NINE + 5))).checkIn).toBeNull();

    // After the grace time the agent is reminded again and shown as late.
    await runShiftNotices({}, at(NINE + 15));
    expect(await notices()).toEqual([`${agent.user.id}:check_in`, `${agent.user.id}:late`, `${lead.user.id}:check_in`].sort());
    const late = await attendanceBoard(hr.actor, { day: DAY }, at(NINE + 16));
    expect(late.rows.find((r) => r.userId === agent.user.id)!.flags).toEqual(expect.arrayContaining(["late", "not_checked_in"]));
    expect(late.rows.find((r) => r.userId === lead.user.id)!.flags).not.toContain("not_checked_in");
    expect((await shiftGate(agent.actor, at(NINE + 16))).checkIn).toMatchObject({ late: true });

    await checkIn(agent.actor, at(NINE + 20));
    expect((await shiftGate(agent.actor, at(NINE + 20))).checkIn).toBeNull();
    const after = await attendanceBoard(hr.actor, { day: DAY }, at(NINE + 21));
    expect(after.rows.some((r) => r.flags.includes("not_checked_in"))).toBe(false);
  });
});

describe("post-shift lock", () => {
  it("locks people still checked in an hour after their shift, never Owners or Admins, and not after checking out", async () => {
    const { ownerActor, admin, hr, agent, lead, manager } = await setup();
    const shift = await saveShift(hr.actor, null, {
      name: `Lock-${randomUUID().slice(0, 4)}`,
      startMinute: NINE,
      endMinute: FIVE_PM,
    });
    await setRoster(hr.actor, { userIds: [agent.user.id, lead.user.id, manager.user.id], shiftId: shift.id, from: DAY, to: DAY });
    await setRoster(ownerActor, { userIds: [admin.user.id, ownerActor.userId], shiftId: shift.id, from: DAY, to: DAY });
    for (const p of [agent.actor, lead.actor, manager.actor, admin.actor, ownerActor]) await checkIn(p, at(NINE));

    // The lead checks out on time: never locked.
    await checkOut(lead.actor, at(FIVE_PM - 2));
    expect(await shiftLock(lead.actor, at(FIVE_PM + 300))).toBeNull();

    expect((await shiftLock(agent.actor, at(FIVE_PM + 59)))!.locked).toBe(false);
    const lock = (await shiftLock(agent.actor, at(FIVE_PM + 61)))!;
    expect(lock).toMatchObject({ locked: true, shiftEnd: at(FIVE_PM).toISOString(), lockAt: at(FIVE_PM + 60).toISOString() });
    await expect(assertNotShiftLocked(agent.actor, at(FIVE_PM + 61))).rejects.toBeInstanceOf(ShiftLockedError);
    expect((await shiftGate(agent.actor, at(FIVE_PM + 61))).lock?.locked).toBe(true);

    // Owners and Admins never lock, whatever the shift data.
    expect(await shiftLock(admin.actor, at(FIVE_PM + 600))).toBeNull();
    expect(await shiftLock(ownerActor, at(FIVE_PM + 600))).toBeNull();
    await assertNotShiftLocked(admin.actor, at(FIVE_PM + 600));

    // The Team board shows who is locked.
    const board = await attendanceBoard(hr.actor, { day: DAY }, at(FIVE_PM + 61));
    expect(board.rows.find((r) => r.userId === agent.user.id)!.flags).toContain("locked");
    expect(board.rows.find((r) => r.userId === lead.user.id)!.lock).toBeNull();

    // Checking out still works behind the lock, and lifts it.
    await checkOut(manager.actor, at(FIVE_PM + 90));
    expect(await shiftLock(manager.actor, at(FIVE_PM + 91))).toBeNull();
  });

  it("lets HR give more time or unlock, audited; others cannot", async () => {
    const { ws, ownerActor, admin, hr, agent, lead } = await setup();
    const shift = await saveShift(hr.actor, null, {
      name: `Ext-${randomUUID().slice(0, 4)}`,
      startMinute: NINE,
      endMinute: FIVE_PM,
    });
    await setRoster(hr.actor, { userIds: [agent.user.id], shiftId: shift.id, from: DAY, to: DAY });
    await setRoster(ownerActor, { userIds: [admin.user.id], shiftId: shift.id, from: DAY, to: DAY });
    await checkIn(agent.actor, at(NINE));
    await checkIn(admin.actor, at(NINE));

    const now = at(FIVE_PM + 61);
    const extended = await overrideShiftLock(hr.actor, agent.user.id, { action: "extend", minutes: 30 }, now);
    expect(extended).toMatchObject({ locked: false, lockAt: at(FIVE_PM + 91).toISOString() });
    expect((await shiftLock(agent.actor, at(FIVE_PM + 90)))!.locked).toBe(false);
    expect((await shiftLock(agent.actor, at(FIVE_PM + 92)))!.locked).toBe(true);
    const ext = await audits(ws.id, "shift.lock_extended");
    expect(ext).toHaveLength(1);
    expect(ext[0]).toMatchObject({ actorId: hr.user.id, targetId: agent.user.id });

    await overrideShiftLock(hr.actor, agent.user.id, { action: "release" }, at(FIVE_PM + 95));
    expect((await shiftLock(agent.actor, at(FIVE_PM + 600)))!.locked).toBe(false);
    expect(await audits(ws.id, "shift.lock_released")).toHaveLength(1);

    await expect(overrideShiftLock(hr.actor, admin.user.id, { action: "release" }, now)).rejects.toThrow(/not found/);
    await expect(overrideShiftLock(lead.actor, agent.user.id, { action: "release" }, now)).rejects.toThrow(/cannot/);
    await expect(overrideShiftLock(hr.actor, agent.user.id, { action: "extend", minutes: 7 }, now)).rejects.toThrow(/more time/);
  });
});
