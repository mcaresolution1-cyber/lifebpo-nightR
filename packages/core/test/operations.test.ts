import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { describe, expect, it } from "vitest";
import {
  addTeamMembers,
  attendanceBoard,
  attendanceCsv,
  checkIn,
  checkOut,
  createTeam,
  getRoster,
  leaderboard,
  localDay,
  myShift,
  saveScores,
  saveShift,
  scoreSheet,
  setBreak,
  setRoster,
  setTarget,
  zonedInstant,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

const TZ = "Asia/Karachi";

describe("time zone helpers", () => {
  it("converts local wall-clock times to instants", () => {
    expect(zonedInstant(TZ, "2026-03-02", 9 * 60).toISOString()).toBe("2026-03-02T04:00:00.000Z");
    // Past midnight: 02:00 the next day.
    expect(zonedInstant(TZ, "2026-03-02", 26 * 60).toISOString()).toBe("2026-03-02T21:00:00.000Z");
    // New York across the daylight-saving change.
    expect(zonedInstant("America/New_York", "2026-03-07", 9 * 60).toISOString()).toBe("2026-03-07T14:00:00.000Z");
    expect(zonedInstant("America/New_York", "2026-03-09", 9 * 60).toISOString()).toBe("2026-03-09T13:00:00.000Z");
    expect(localDay(TZ, new Date("2026-03-02T20:30:00Z"))).toBe("2026-03-03");
  });
});

describe("shifts and attendance", () => {
  it("flags late check-ins, tracks breaks and handles night shifts across midnight", async () => {
    const { ws, ownerActor } = await makeWorkspace();
    const lead = await addMember(ws.id, ws.slug, "TEAM_LEAD");
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    const outsider = await addMember(ws.id, ws.slug, "AGENT");
    const team = await createTeam(ownerActor, { kind: "CAMPAIGN", name: `Night-${randomUUID().slice(0, 4)}` });
    await addTeamMembers(ownerActor, team.id, [lead.user.id], true);
    await addTeamMembers(ownerActor, team.id, [agent.user.id]);

    // 20:00–05:00 Karachi time, 10 minutes' grace, 45 minutes of breaks.
    await expect(saveShift(lead.actor, null, { name: "Night", startMinute: 1200, endMinute: 300 })).rejects.toThrow(
      /workspace-wide/,
    );
    const night = await saveShift(ownerActor, null, {
      name: "Night",
      startMinute: 1200,
      endMinute: 300,
      graceMinutes: 10,
      breakMinutes: 45,
    });

    // A team lead rosters their own team, but nobody outside it.
    await expect(
      setRoster(lead.actor, { userIds: [outsider.user.id], shiftId: night.id, from: "2026-03-02", to: "2026-03-02" }),
    ).rejects.toThrow(/outside/);
    await expect(
      setRoster(agent.actor, { userIds: [agent.user.id], shiftId: night.id, from: "2026-03-02", to: "2026-03-02" }),
    ).rejects.toThrow(/cannot edit/);
    await setRoster(lead.actor, {
      userIds: [agent.user.id],
      shiftId: night.id,
      from: "2026-03-02",
      to: "2026-03-06",
      weekdays: [1, 2, 3],
    });
    const roster = await getRoster(lead.actor, { from: "2026-03-02", days: 5 });
    expect(roster.entries[agent.user.id]).toEqual({ "2026-03-02": night.id, "2026-03-03": night.id, "2026-03-04": night.id });
    expect(roster.people.map((p) => p.userId)).not.toContain(outsider.user.id);

    // Check-in opens two hours early; 20:25 local is 25 minutes late.
    await expect(checkIn(agent.actor, new Date("2026-03-02T12:00:00Z"))).rejects.toThrow(/two hours/);
    const at = (local: string) => new Date(zonedInstant(TZ, "2026-03-02", 0).getTime() + Number(local) * 60_000);
    let me = await checkIn(agent.actor, at(String(20 * 60 + 25)));
    expect(me.attendance?.lateMinutes).toBe(25);
    await expect(checkIn(agent.actor, at(String(20 * 60 + 26)))).rejects.toThrow(/already checked in/);

    // After midnight it is still the 2nd's shift.
    await setBreak(agent.actor, true, at(String(24 * 60 + 30)));
    me = await setBreak(agent.actor, false, at(String(24 * 60 + 90)));
    expect(me.shift?.date).toBe("2026-03-02");
    expect(me.attendance?.breakMinutes).toBe(60);

    const board = await attendanceBoard(lead.actor, { day: "2026-03-02" }, at(String(24 * 60 + 100)));
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0]!.flags).toEqual(expect.arrayContaining(["late", "over_break"]));

    me = await checkOut(agent.actor, at(String(28 * 60)));
    expect(me.attendance?.checkOutAt).toBeTruthy();
    const after = await attendanceBoard(lead.actor, { day: "2026-03-02" }, at(String(29 * 60)));
    expect(after.rows[0]!.flags).toContain("left_early");

    // The next night nobody checked in: late (not checked in) once the grace time passes, absent once it ends.
    const nextNight = new Date(zonedInstant(TZ, "2026-03-03", 20 * 60 + 30).getTime());
    expect((await attendanceBoard(lead.actor, { day: "2026-03-03" }, nextNight)).rows[0]!.flags).toEqual(
      expect.arrayContaining(["late", "not_checked_in"]),
    );
    const morning = new Date(zonedInstant(TZ, "2026-03-03", 29 * 60).getTime());
    expect((await attendanceBoard(lead.actor, { day: "2026-03-03" }, morning)).rows[0]!.flags).toContain("absent");

    // Agents only see themselves; exports are audited and team leads may export their team.
    expect((await attendanceBoard(agent.actor, { day: "2026-03-02" })).rows.map((r) => r.userId)).toEqual([agent.user.id]);
    await expect(attendanceCsv(agent.actor, { from: "2026-03-01", to: "2026-03-05" })).rejects.toThrow(/cannot export/);
    const csv = await attendanceCsv(lead.actor, { from: "2026-03-01", to: "2026-03-05" });
    expect(csv).toContain("Night");
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(2);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, action: "attendance.exported" } })).toBe(1);
  });

  it("allows checking in without a rostered shift (never late)", async () => {
    const { ws } = await makeWorkspace();
    const agent = await addMember(ws.id, ws.slug, "AGENT");
    const me = await checkIn(agent.actor);
    expect(me.shift).toBeNull();
    expect(me.attendance?.lateMinutes).toBe(0);
    expect((await myShift(agent.actor)).attendance?.checkOutAt).toBeNull();
  });
});

describe("leaderboard", () => {
  async function boardSetup() {
    const { ws, ownerActor } = await makeWorkspace();
    const a = await addMember(ws.id, ws.slug, "AGENT");
    const b = await addMember(ws.id, ws.slug, "AGENT");
    const outsider = await addMember(ws.id, ws.slug, "AGENT");
    const tl = await addMember(ws.id, ws.slug, "TEAM_LEAD");
    const campaign = await createTeam(ownerActor, { kind: "CAMPAIGN", name: `Solar-${randomUUID().slice(0, 4)}` });
    await addTeamMembers(ownerActor, campaign.id, [a.user.id, b.user.id, tl.user.id]);
    return { ws, ownerActor, a, b, outsider, tl, campaign };
  }

  it("adds up entered results, ranks ties together and compares with the previous period", async () => {
    const { ws, a, b, tl, campaign } = await boardSetup();
    const now = new Date("2026-03-04T08:00:00Z"); // Wednesday in Karachi.
    const enter = (day: string, values: [string, number | null][]) =>
      saveScores(
        tl.actor,
        { teamId: campaign.id, metric: "SALES", day, entries: values.map(([userId, value]) => ({ userId, value })) },
        now,
      );
    await enter("2026-03-04", [
      [a.user.id, 3],
      [b.user.id, 3],
    ]);
    await enter("2026-03-03", [
      [a.user.id, 1],
      [b.user.id, 4],
    ]);
    await enter("2026-02-25", [[a.user.id, 2]]); // Last week.

    const day = await leaderboard(tl.actor, { teamId: campaign.id, metric: "SALES", period: "DAY" }, now);
    expect(day.total).toBe(6);
    expect(day.previousTotal).toBe(5);
    expect(
      day.rows
        .filter((r) => r.rank === 1)
        .map((r) => r.userId)
        .sort(),
    ).toEqual([a.user.id, b.user.id].sort());
    expect(day.rows.find((r) => r.userId === tl.user.id)).toMatchObject({ value: 0, rank: 3 });

    const week = await leaderboard(a.actor, { teamId: campaign.id, metric: "SALES", period: "WEEK" }, now);
    expect(week.rows[0]).toMatchObject({ userId: b.user.id, value: 7, rank: 1 });
    // The week is still running: compared with Monday to Wednesday of last week.
    expect(week.partial).toBe(true);
    expect(week.previousTotal).toBe(2);
    // Transfers are counted separately.
    expect((await leaderboard(a.actor, { teamId: campaign.id, metric: "TRANSFERS", period: "WEEK" }, now)).total).toBe(0);

    // Re-entering a day replaces it; null clears a person's result.
    await enter("2026-03-04", [[a.user.id, null]]);
    const sheet = await scoreSheet(tl.actor, { teamId: campaign.id, metric: "SALES", day: "2026-03-04" }, now);
    expect(sheet.rows.find((r) => r.userId === a.user.id)?.value).toBeNull();
    expect(sheet.rows.find((r) => r.userId === b.user.id)?.value).toBe(3);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, action: "scores.entered" } })).toBe(4);
  });

  it("lets only the team's leads enter results and set targets, for members and past days", async () => {
    const { a, outsider, tl, campaign } = await boardSetup();
    const now = new Date("2026-03-04T08:00:00Z");
    const entry = (userId: string, day = "2026-03-04") => ({
      teamId: campaign.id,
      metric: "SALES",
      day,
      entries: [{ userId, value: 1 }],
    });
    await expect(saveScores(a.actor, entry(a.user.id), now)).rejects.toThrow(/cannot enter/);
    await expect(scoreSheet(a.actor, { teamId: campaign.id, metric: "SALES" }, now)).rejects.toThrow(/cannot enter/);
    await expect(saveScores(tl.actor, entry(outsider.user.id), now)).rejects.toThrow(/people in this team/);
    await expect(saveScores(tl.actor, entry(a.user.id, "2026-03-05"), now)).rejects.toThrow(/future/);
    await expect(saveScores(tl.actor, entry(a.user.id, "2025-12-01"), now)).rejects.toThrow(/older than two months/);
    // Someone outside the team cannot even open its board.
    await expect(leaderboard(outsider.actor, { teamId: campaign.id }, now)).rejects.toThrow(/not found/);

    await expect(setTarget(a.actor, { teamId: campaign.id, metric: "SALES", period: "DAY", value: 5 })).rejects.toThrow(
      /cannot set/,
    );
    await setTarget(tl.actor, { teamId: campaign.id, metric: "SALES", period: "DAY", value: 5, perPerson: 2 });
    const board = await leaderboard(a.actor, { teamId: campaign.id, metric: "SALES", period: "DAY" }, now);
    expect(board.target).toMatchObject({ value: 5, perPerson: 2 });
  });
});
