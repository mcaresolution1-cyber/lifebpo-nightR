import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  addDnc,
  addTeamMembers,
  assignLead,
  attendanceBoard,
  attendanceCsv,
  checkIn,
  checkOut,
  createChannel,
  createLead,
  createTeam,
  decryptField,
  encryptField,
  getLead,
  getRoster,
  httpNumberCheckProvider,
  internalDncProvider,
  leaderboard,
  leadsCsv,
  listLeads,
  localDay,
  moveLead,
  myShift,
  normalizePhone,
  revealLead,
  saveShift,
  setBreak,
  setNumberCheckProviders,
  setRoster,
  setTarget,
  updateLead,
  zonedInstant,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

beforeAll(() => {
  process.env.LEAD_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});
afterEach(() => setNumberCheckProviders(null));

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

    // The next night nobody checked in: absent once the grace time passes.
    const nextNight = new Date(zonedInstant(TZ, "2026-03-03", 20 * 60 + 30).getTime());
    expect((await attendanceBoard(lead.actor, { day: "2026-03-03" }, nextNight)).rows[0]!.flags).toContain("absent");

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

describe("lead personal data", () => {
  it("encrypts fields and normalizes phone numbers", () => {
    const enc = encryptField("1990-04-01");
    expect(enc).not.toContain("1990");
    expect(encryptField("1990-04-01")).not.toBe(enc);
    expect(decryptField(enc)).toBe("1990-04-01");
    // Flip one bit of the ciphertext itself (changing the last base64 character can touch only padding bits).
    const [v, iv, tag, data] = enc.split(".") as [string, string, string, string];
    const bytes = Buffer.from(data, "base64url");
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    expect(() => decryptField([v, iv, tag, bytes.toString("base64url")].join("."))).toThrow();
    expect(normalizePhone("+1 (555) 010-2030")).toBe("+15550102030");
    expect(normalizePhone("0300 1234567")).toBe("03001234567");
    expect(normalizePhone("call me")).toBeNull();
    expect(normalizePhone("12")).toBeNull();
  });
});

async function leadSetup() {
  const { ws, ownerActor } = await makeWorkspace();
  const fronter = await addMember(ws.id, ws.slug, "AGENT");
  const verifier = await addMember(ws.id, ws.slug, "AGENT");
  const other = await addMember(ws.id, ws.slug, "AGENT");
  const tl = await addMember(ws.id, ws.slug, "TEAM_LEAD");
  const ch = await createChannel(ownerActor, {
    name: `leads-${randomUUID().slice(0, 6)}`,
    memberIds: [fronter.user.id, verifier.user.id, other.user.id, tl.user.id],
  });
  const campaign = await createTeam(ownerActor, { kind: "CAMPAIGN", name: `Solar-${randomUUID().slice(0, 4)}` });
  await addTeamMembers(ownerActor, campaign.id, [fronter.user.id, verifier.user.id, tl.user.id]);
  return { ws, ownerActor, fronter, verifier, other, tl, ch, campaign };
}

describe("lead board", () => {
  it("stores personal data encrypted, masks it, and logs every reveal", async () => {
    const { ws, ownerActor, fronter, other, ch, campaign } = await leadSetup();
    const lead = await createLead(fronter.actor, {
      customerName: "Jordan Fake",
      phone: "+1 555 010 2030",
      dob: "1980-05-06",
      address: "12 Sample Street, Testville",
      conversationId: ch.id,
      campaignId: campaign.id,
    });
    expect(lead.ref).toBe("L-1001");
    expect(lead.phone).toBe("•••• 2030");
    expect(lead.dob).not.toContain("1980");
    expect(lead.numberCheck.status).toBe("CLEAR");

    const raw = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(JSON.stringify(raw)).not.toMatch(/5550102030|1980-05-06|Sample Street/);

    // The creator (scope "assigned") may reveal; another agent cannot even find the lead.
    expect(await revealLead(fronter.actor, lead.id)).toEqual({
      phone: "+15550102030",
      dob: "1980-05-06",
      address: "12 Sample Street, Testville",
    });
    await expect(revealLead(other.actor, lead.id)).rejects.toThrow(/not found/);
    expect(await listLeads(other.actor)).toEqual([]);
    await revealLead(ownerActor, lead.id);
    const views = await prisma.auditLog.findMany({ where: { workspaceId: ws.id, action: "lead.pii_viewed" } });
    expect(views.map((v) => v.actorId).sort()).toEqual([fronter.user.id, ownerActor.userId].sort());

    // The card in the channel carries no personal data.
    const card = await prisma.message.findFirstOrThrow({ where: { conversationId: ch.id, kind: "LEAD" } });
    expect(card.body).toContain("L-1001");
    expect(JSON.stringify(card)).not.toMatch(/2030|1980|Sample/);
  });

  it("detects duplicates by phone number", async () => {
    const { fronter, verifier, ch } = await leadSetup();
    const first = await createLead(fronter.actor, { customerName: "Sam One", phone: "(555) 010-9999", conversationId: ch.id });
    await expect(
      createLead(verifier.actor, { customerName: "Sam Again", phone: "+1 555-010-9999", conversationId: ch.id }),
    ).rejects.toThrow(/already exists \(L-1001\)/);
    const second = await createLead(verifier.actor, {
      customerName: "Sam Again",
      phone: "+1 555-010-9999",
      conversationId: ch.id,
      allowDuplicate: true,
    });
    expect(second.duplicateOf?.ref).toBe(first.ref);
    // The verifier may not open the first lead, so only its reference is shared.
    expect(second.duplicateOf?.id).toBeNull();
    expect(
      (
        await createLead(fronter.actor, {
          customerName: "Sam Three",
          phone: "5550109999",
          conversationId: ch.id,
          allowDuplicate: true,
        })
      ).duplicateOf?.id,
    ).toBe(first.id);
    expect(second.duplicates).toBe(0);
  });

  it("moves through stages with cards, history, hand-offs and conversion credit", async () => {
    const { ws, ownerActor, fronter, verifier, tl, ch, campaign } = await leadSetup();
    const lead = await createLead(fronter.actor, {
      customerName: "Alex Sample",
      phone: "555 010 1111",
      conversationId: ch.id,
      campaignId: campaign.id,
    });
    await moveLead(fronter.actor, lead.id, { stage: "VERIFICATION" });
    // Hand-off: the fronter assigns to the verifier and keeps seeing it as its creator.
    await assignLead(fronter.actor, lead.id, verifier.user.id);
    await moveLead(verifier.actor, lead.id, { stage: "VALIDATION" });
    await moveLead(verifier.actor, lead.id, { stage: "CLOSER" });
    const done = await moveLead(verifier.actor, lead.id, { stage: "CONVERTED", note: "Signed" });
    expect(done.stage).toBe("CONVERTED");
    await expect(moveLead(verifier.actor, lead.id, { stage: "CLOSER" })).rejects.toThrow(/reopen/);

    const cards = await prisma.message.findMany({ where: { conversationId: ch.id, kind: "LEAD" }, orderBy: { seq: "asc" } });
    expect(cards.map((c) => (c.meta as { stage: string }).stage)).toEqual([
      "NEW",
      "VERIFICATION",
      "VALIDATION",
      "CLOSER",
      "CONVERTED",
    ]);
    const { events } = await getLead(ownerActor, lead.id);
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["CREATED", "STAGE", "ASSIGNED", "NUMBER_CHECK"]));

    // Leaderboard: the conversion counts for the verifier (assignee), the lead for the fronter (creator).
    const conv = await leaderboard(tl.actor, { teamId: campaign.id, metric: "LEADS_CONVERTED", period: "DAY" });
    expect(conv.rows[0]).toMatchObject({ userId: verifier.user.id, value: 1, rank: 1 });
    const created = await leaderboard(tl.actor, { teamId: campaign.id, metric: "LEADS_CREATED", period: "MONTH" });
    expect(created.rows.find((r) => r.userId === fronter.user.id)?.value).toBe(1);
    expect(created.total).toBe(1);

    // Team leads set their team's targets; agents cannot.
    await expect(
      setTarget(fronter.actor, { teamId: campaign.id, metric: "LEADS_CONVERTED", period: "DAY", value: 5 }),
    ).rejects.toThrow(/cannot set/);
    await setTarget(tl.actor, { teamId: campaign.id, metric: "LEADS_CONVERTED", period: "DAY", value: 5, perPerson: 2 });
    expect(
      (await leaderboard(fronter.actor, { teamId: campaign.id, metric: "LEADS_CONVERTED", period: "DAY" })).target?.value,
    ).toBe(5);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, action: "lead.stage_changed" } })).toBe(4);
  });

  it("checks numbers against the do-not-call list and external providers", async () => {
    const { ownerActor, fronter, ch } = await leadSetup();
    const lead = await createLead(fronter.actor, {
      customerName: "Pat Example",
      phone: "+92 300 1234567",
      conversationId: ch.id,
    });
    expect(lead.numberCheck.status).toBe("CLEAR");
    await expect(addDnc(fronter.actor, { numbers: "03001234567" })).rejects.toThrow(/whole workspace/);
    const added = await addDnc(ownerActor, {
      numbers: "03001234567\nnot a number\n0300 1234567",
      reason: "Asked not to be called",
    });
    expect(added).toEqual({ added: 1, invalid: 1, leadsFlagged: 1 });
    const flagged = (await listLeads(fronter.actor))[0]!;
    expect(flagged.numberCheck.status).toBe("FLAGGED");
    expect(flagged.numberCheck.detail).toContain("Asked not to be called");
    await moveLead(fronter.actor, lead.id, { stage: "VERIFICATION" });
    await expect(moveLead(fronter.actor, lead.id, { stage: "CLOSER" })).rejects.toThrow(/do-not-call/);

    // A failing external provider records an error rather than a clear result.
    const failing = httpNumberCheckProvider({ url: "http://127.0.0.1:9/check", timeoutMs: 500 });
    setNumberCheckProviders([internalDncProvider, failing]);
    const other = await createLead(fronter.actor, { customerName: "Robin Test", phone: "555 010 4242", conversationId: ch.id });
    expect(other.numberCheck.status).toBe("ERROR");
    setNumberCheckProviders([
      { name: "Stub list", check: async ({ phone }) => ({ listed: phone.endsWith("4242"), detail: "Litigator" }) },
    ]);
    const again = await updateLead(fronter.actor, other.id, { phone: "555 010 4243" });
    expect(again.numberCheck.status).toBe("CLEAR");
  });

  it("masks exports unless personal data is allowed and asked for, and audits them", async () => {
    const { ws, ownerActor, fronter, ch } = await leadSetup();
    await createLead(fronter.actor, {
      customerName: "Casey Demo",
      phone: "555 010 7777",
      dob: "1975-01-02",
      conversationId: ch.id,
    });
    await expect(leadsCsv(fronter.actor, { includePii: false })).rejects.toThrow(/permission/);
    expect(await leadsCsv(ownerActor, { includePii: false })).not.toContain("5550107777");
    const full = await leadsCsv(ownerActor, { includePii: true });
    expect(full).toContain("5550107777");
    expect(full).toContain("1975-01-02");
    const audits = await prisma.auditLog.findMany({
      where: { workspaceId: ws.id, action: "lead.exported" },
      orderBy: { createdAt: "asc" },
    });
    expect(audits.map((a) => (a.meta as { withPersonalData: number }).withPersonalData)).toEqual([0, 1]);
  });
});
