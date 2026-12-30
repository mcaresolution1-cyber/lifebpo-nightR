import { randomUUID } from "node:crypto";
import { prisma } from "@teamhub/db";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addTeamMembers,
  checkIn,
  createTeam,
  getPlatformMailSettings,
  getWorkspaceEmail,
  hrEmailAudience,
  listEmailLog,
  listHrEmails,
  MAX_ATTEMPTS,
  runOutbox,
  runViolationEmails,
  savePlatformMailSettings,
  saveWorkspaceEmail,
  sendPlatformTestEmail,
  saveShift,
  sendHrEmail,
  sendMail,
  sendTestEmail,
  setBreak,
  setMailTransportForTests,
  setMemberActive,
  setRoster,
  type TechAdmin,
  zonedInstant,
} from "../src/index";
import { addMember, makeTechAdmin, makeWorkspace } from "./helpers";

type Sent = { to: string; subject: string; text: string; from: string };
let sent: Sent[] = [];
let failNext = 0;
const capture = async (m: Sent) => {
  if (failNext > 0) {
    failNext--;
    throw new Error("421 try again later");
  }
  sent.push(m);
};
let tech: TechAdmin;
beforeEach(async () => {
  sent = [];
  failNext = 0;
  setMailTransportForTests(capture);
  await prisma.platformMailSettings.deleteMany();
  tech = await makeTechAdmin();
});
afterEach(() => setMailTransportForTests(null));
afterAll(() => setMailTransportForTests(null));

const settings = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  host: "smtp.acme.test",
  port: 587,
  security: "starttls",
  username: "mailer@acme.test",
  password: "s3cret-app-password",
  fromName: "Acme HR",
  fromEmail: "hr@acme.test",
  replyTo: "",
  ...over,
});
const choices = (over: Record<string, boolean> = {}) => ({
  violationLate: true,
  violationNoShow: true,
  violationBreak: true,
  ...over,
});

async function setup() {
  const { ws, owner, ownerActor } = await makeWorkspace();
  const people = {
    admin: await addMember(ws.id, ws.slug, "ADMIN"),
    hr: await addMember(ws.id, ws.slug, "HR"),
    lead: await addMember(ws.id, ws.slug, "TEAM_LEAD"),
    agent: await addMember(ws.id, ws.slug, "AGENT"),
    other: await addMember(ws.id, ws.slug, "AGENT"),
  };
  return { ws, owner, ownerActor, ...people };
}

describe("mail server settings", () => {
  it("the Tech Administration sets the one mail server; the password is encrypted, never returned, and audited", async () => {
    const saved = await savePlatformMailSettings(tech, settings());
    expect(saved).toMatchObject({ configured: true, host: "smtp.acme.test", hasPassword: true, fromEmail: "hr@acme.test" });
    expect(JSON.stringify(saved)).not.toContain("s3cret");
    const row = await prisma.platformMailSettings.findUniqueOrThrow({ where: { id: "default" } });
    expect(row.passwordEnc).toBeTruthy();
    expect(row.passwordEnc).not.toContain("s3cret");

    // Saving without a password keeps it; an empty one removes it.
    const { password: _drop, ...noPassword } = settings({ fromName: "Acme People" });
    expect(await savePlatformMailSettings(tech, noPassword)).toMatchObject({ hasPassword: true, fromName: "Acme People" });
    expect(await savePlatformMailSettings(tech, settings({ password: "" }))).toMatchObject({ hasPassword: false });
    expect(await getPlatformMailSettings(tech)).toMatchObject({ hasPassword: false, fromName: "Acme HR" });

    await expect(savePlatformMailSettings(tech, settings({ host: "http://evil" }))).rejects.toThrow(/host name/);
    await expect(savePlatformMailSettings(tech, settings({ fromEmail: "nope" }))).rejects.toThrow();

    const log = await prisma.auditLog.findMany({
      where: { workspaceId: null, actorId: tech.userId, action: "mail.settings.updated" },
    });
    expect(log).toHaveLength(3);
    expect(JSON.stringify(log.map((l) => l.meta))).not.toContain("s3cret");

    expect(await sendPlatformTestEmail(tech, {})).toMatchObject({ ok: true, to: tech.email });
    expect(sent.at(-1)).toMatchObject({ to: tech.email, from: '"Acme HR" <hr@acme.test>' });
  });

  it("workspace admins choose only which notices are emailed, and see whether email works", async () => {
    const { ws, admin, hr } = await setup();
    await expect(getWorkspaceEmail(hr.actor)).rejects.toThrow();
    await expect(saveWorkspaceEmail(hr.actor, choices())).rejects.toThrow();
    // Server columns sent by an old client are ignored: only the choices are saved.
    const saved = await saveWorkspaceEmail(admin.actor, { ...choices({ violationBreak: false }), host: "smtp.evil.test" });
    expect(saved).toMatchObject({ violationLate: true, violationBreak: false, ready: true });
    const row = await prisma.mailSettings.findUniqueOrThrow({ where: { workspaceId: ws.id } });
    expect(row.host).toBe("");
    await savePlatformMailSettings(tech, settings());
    expect((await getWorkspaceEmail(admin.actor)).from).toBe('"Acme HR" <hr@acme.test>');
  });

  it("every workspace sends from the platform sender, logs every email without its body, and tests the connection", async () => {
    const { ws, admin, hr } = await setup();
    await savePlatformMailSettings(tech, settings());
    const r = await sendTestEmail(admin.actor, {});
    expect(r.ok).toBe(true);
    expect(sent[0]).toMatchObject({ to: admin.user.email, from: '"Acme HR" <hr@acme.test>' });
    await expect(sendTestEmail(hr.actor, {})).rejects.toThrow();

    failNext = 1;
    const bad = await sendTestEmail(admin.actor, { to: "someone@acme.test" });
    expect(bad).toMatchObject({ ok: false, error: "421 try again later" });

    const log = await listEmailLog(admin.actor);
    expect(log.map((l) => [l.kind, l.status])).toEqual([
      ["test", "FAILED"],
      ["test", "SENT"],
    ]);
    const rows = await prisma.emailMessage.findMany({ where: { workspaceId: ws.id } });
    expect(rows.every((x) => x.text === "" && x.html === "")).toBe(true);
    // HR sees HR and violation emails only.
    expect(await listEmailLog(hr.actor)).toEqual([]);
    await expect(listEmailLog(hr.actor, { kind: "test" })).rejects.toThrow();
  });

  it("emails without a workspace given (password resets) go through the platform server and into the person's log", async () => {
    const { ws, agent } = await setup();
    await savePlatformMailSettings(tech, settings({ fromName: "Acme Support" }));
    await sendMail({ to: agent.user.email, subject: "Reset your password", text: "link" }, { kind: "reset" });
    expect(sent[0]!.from).toBe('"Acme Support" <hr@acme.test>');
    const row = await prisma.emailMessage.findFirstOrThrow({ where: { workspaceId: ws.id, kind: "reset" } });
    expect(row).toMatchObject({ status: "SENT", toEmail: agent.user.email, text: "" });
  });

  it("without any mail server nothing is sent and the log says why", async () => {
    setMailTransportForTests(null);
    const prev = process.env.SMTP_URL;
    delete process.env.SMTP_URL;
    try {
      const { ws, agent } = await setup();
      expect(await sendMail({ to: agent.user.email, subject: "Hi", text: "x" }, { workspaceId: ws.id, kind: "invite" })).toEqual({
        delivered: false,
      });
      const row = await prisma.emailMessage.findFirstOrThrow({ where: { workspaceId: ws.id } });
      expect(row).toMatchObject({ status: "SKIPPED", error: "Email is not set up." });
    } finally {
      if (prev !== undefined) process.env.SMTP_URL = prev;
    }
  });
});

describe("HR email", () => {
  it("HR writes to people and teams; each active person gets their own copy through the outbox", async () => {
    const { ws, ownerActor, hr, lead, agent, other } = await setup();
    const team = await createTeam(ownerActor, { kind: "CAMPAIGN", name: `Squad ${randomUUID().slice(0, 4)}` });
    await addTeamMembers(ownerActor, team.id, [agent.user.id]);
    await addTeamMembers(ownerActor, team.id, [lead.user.id], true);
    await setMemberActive(ownerActor, other.user.id, false);

    await expect(sendHrEmail(agent.actor, { everyone: true, subject: "x", body: "y" })).rejects.toThrow();
    await expect(sendHrEmail(hr.actor, { subject: "x", body: "y" })).rejects.toThrow(/Choose who/);
    const audience = await hrEmailAudience(hr.actor);
    expect(audience.people.map((p) => p.userId)).not.toContain(other.user.id);
    expect(audience.teams.find((t) => t.id === team.id)?.memberIds.sort()).toEqual([agent.user.id, lead.user.id].sort());

    const r = await sendHrEmail(hr.actor, {
      teamIds: [team.id],
      userIds: [other.user.id, agent.user.id],
      subject: "New break policy\r\nBcc: x@evil.test",
      body: "Lunch is now 45 minutes.\n\nThanks.",
    });
    expect(r.recipients).toBe(2); // the deactivated person is left out; the agent counted once
    expect(sent).toHaveLength(0); // queued, not sent in the request
    expect(await runOutbox(new Date(Date.now() + 1000))).toMatchObject({ sent: 2 });
    expect(sent.map((s) => s.to).sort()).toEqual([agent.user.email, lead.user.email].sort());
    expect(sent[0]!.subject).toBe("New break policy Bcc: x@evil.test");
    expect(sent.find((s) => s.to === agent.user.email)!.text).toMatch(/^Hello AGENT,\n\nLunch is now 45 minutes\./);

    const [h] = await listHrEmails(hr.actor);
    expect(h).toMatchObject({ recipients: 2, sent: 2, failed: 0, pending: 0, body: "Lunch is now 45 minutes.\n\nThanks." });
    expect((await listEmailLog(hr.actor)).filter((l) => l.kind === "hr")).toHaveLength(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "email.hr.sent" } });
    expect(audit.meta).toMatchObject({ recipients: 2 });
  });

  it("retries a failed email and gives up after the last attempt", async () => {
    const { hr, agent } = await setup();
    await sendHrEmail(hr.actor, { userIds: [agent.user.id], subject: "Hi", body: "Hello" });
    failNext = 99;
    let now = Date.now() + 1000;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await runOutbox(new Date(now));
      now += 2 * 60 * 60_000;
    }
    const row = await prisma.emailMessage.findFirstOrThrow({ where: { toUserId: agent.user.id, kind: "hr" } });
    expect(row).toMatchObject({ status: "FAILED", attempts: MAX_ATTEMPTS, text: "", html: "" });
    const [h] = await listHrEmails(hr.actor);
    expect(h).toMatchObject({ failed: 1, sent: 0 });
  });
});

describe("attendance violation emails", () => {
  const TZ = "Asia/Karachi";
  const DAY = "2027-07-12";
  const at = (minute: number) => zonedInstant(TZ, DAY, minute);
  const NINE = 9 * 60;

  async function shiftDay() {
    const env = await setup();
    const team = await createTeam(env.ownerActor, { kind: "CAMPAIGN", name: `Floor ${randomUUID().slice(0, 4)}` });
    await addTeamMembers(env.ownerActor, team.id, [env.agent.user.id, env.other.user.id]);
    await addTeamMembers(env.ownerActor, team.id, [env.lead.user.id], true);
    const shift = await saveShift(env.hr.actor, null, {
      name: `Day-${randomUUID().slice(0, 4)}`,
      startMinute: NINE,
      endMinute: 13 * 60,
      graceMinutes: 10,
      breakMinutes: 30,
    });
    await setRoster(env.hr.actor, {
      userIds: [env.agent.user.id, env.other.user.id, env.lead.user.id],
      shiftId: shift.id,
      from: DAY,
      to: DAY,
    });
    await setRoster(env.ownerActor, { userIds: [env.admin.user.id], shiftId: shift.id, from: DAY, to: DAY });
    return env;
  }
  const notices = (workspaceId: string) =>
    prisma.violationNotice.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } });

  it("late check-in, a break past its limit, breaks past the allowance and a no-show: emailed once to the person, HR and the lead", async () => {
    const { ws, hr, lead, agent, other, admin } = await shiftDay();
    const shortBreak =
      (await prisma.breakType.findFirst({ where: { workspaceId: ws.id, maxMinutes: { lte: 15 } } })) ??
      (await prisma.breakType.create({ data: { workspaceId: ws.id, name: "Short", maxMinutes: 15 } }));

    await checkIn(agent.actor, at(NINE + 25)); // 25 minutes late (grace 10)
    await checkIn(lead.actor, at(NINE)); // on time
    await checkIn(admin.actor, at(NINE + 40)); // Admins are never checked
    await setBreak(agent.actor, true, at(NINE + 60), shortBreak.id);
    await setBreak(agent.actor, false, at(NINE + 100), shortBreak.id); // 40 minutes: past 15 and past the 30 allowed

    await runViolationEmails(at(NINE + 101));
    await runViolationEmails(at(NINE + 102)); // nothing twice
    expect((await notices(ws.id)).map((n) => [n.userId, n.kind])).toEqual([
      [agent.user.id, "late"],
      [agent.user.id, "break_over"],
      [agent.user.id, "breaks_total"],
    ]);

    // The shift ends: the other agent never came.
    await runViolationEmails(at(13 * 60 + 1));
    const all = await notices(ws.id);
    expect(all.at(-1)).toMatchObject({ userId: other.user.id, kind: "no_show" });
    expect(all).toHaveLength(4);

    await runOutbox(new Date(at(13 * 60 + 2).getTime() + 60 * 60_000 * 24 * 365));
    const late = sent.filter((s) => s.subject.startsWith("Late check-in"));
    expect(late.map((s) => s.to).sort()).toEqual([agent.user.email, hr.user.email, lead.user.email].sort());
    expect(late.find((s) => s.to === agent.user.email)!.text).toMatch(/^You checked in 25 minutes late/);
    expect(late.find((s) => s.to === hr.user.email)!.subject).toMatch(/: AGENT$/);
    expect(sent.find((s) => s.subject.startsWith("Break over the limit") && s.to === agent.user.email)!.text).toMatch(
      /lasted 40 minutes; the limit is 15 minutes/,
    );
    const noShow = sent.filter((s) => s.subject.startsWith("Missed shift"));
    expect(noShow.map((s) => s.to).sort()).toEqual([other.user.email, hr.user.email, lead.user.email].sort());
    expect(sent.some((s) => s.to === admin.user.email)).toBe(false);
  });

  it("turned-off kinds are not emailed, and nothing goes out without a mail server", async () => {
    const { ws, admin, agent } = await shiftDay();
    await saveWorkspaceEmail(admin.actor, choices({ violationLate: false }));
    await checkIn(agent.actor, at(NINE + 30));
    await runViolationEmails(at(NINE + 31));
    expect(await notices(ws.id)).toEqual([]);

    setMailTransportForTests(null);
    const prev = process.env.SMTP_URL;
    delete process.env.SMTP_URL;
    try {
      await savePlatformMailSettings(tech, settings({ enabled: false }));
      await runViolationEmails(at(13 * 60 + 1));
      expect(await notices(ws.id)).toEqual([]);
    } finally {
      if (prev !== undefined) process.env.SMTP_URL = prev;
    }
  });
});
