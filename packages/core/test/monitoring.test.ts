import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@teamhub/db";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityReport,
  attendanceCsv,
  checkIn,
  checkOut,
  consentStatus,
  createRecordingPublisher,
  deleteExpiredScreenshots,
  grantScreenshots,
  LocalDiskStorage,
  monitoringState,
  monitoringTerms,
  myActivity,
  myShift,
  readScreenshot,
  recordActivityTick,
  recordConsent,
  requestRawAccess,
  saveBreakType,
  screenshotLink,
  setBreak,
  setRealtimePublisher,
  setStorage,
  updateMonitoringPolicy,
  uploadScreenshot,
} from "../src/index";
import { addMember, makeWorkspace } from "./helpers";

// A tiny JPEG: SOI marker plus filler; the server checks the magic bytes only.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake-screenshot-pixels")]);
const shot = () => Readable.from(JPEG);
const tick = (over: Partial<{ activeSeconds: number; idleSeconds: number; idle: boolean; sharing: boolean }> = {}) => ({
  activeSeconds: 50,
  idleSeconds: 10,
  idle: false,
  sharing: true,
  idleSource: "system" as const,
  ...over,
});
const POLICY = {
  enabled: true,
  captureMinutes: 10,
  idleMinutes: 5,
  retentionDays: 30,
  rawAccessLeads: false,
  rawAccessAdmins: false,
  monitoredRoles: ["AGENT"],
};

let storageDir = "";
let recorder = createRecordingPublisher();

beforeAll(() => {
  storageDir = mkdtempSync(path.join(tmpdir(), "monitoring-test-"));
  setStorage(new LocalDiskStorage(storageDir));
});
beforeEach(() => {
  recorder = createRecordingPublisher();
  setRealtimePublisher(recorder.publisher);
});

async function setup(policy: Partial<typeof POLICY> = {}) {
  const { ws, ownerActor } = await makeWorkspace();
  const agent = await addMember(ws.id, ws.slug, "AGENT");
  const admin = await addMember(ws.id, ws.slug, "ADMIN");
  const lead = await addMember(ws.id, ws.slug, "TEAM_LEAD");
  const team = await prisma.team.create({ data: { workspaceId: ws.id, kind: "CAMPAIGN", name: "Night" } });
  await prisma.teamMember.createMany({
    data: [
      { teamId: team.id, userId: agent.user.id },
      { teamId: team.id, userId: lead.user.id, isLead: true },
    ],
  });
  await updateMonitoringPolicy(ownerActor, { ...POLICY, ...policy });
  return { ws, ownerActor, agent, admin, lead };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function agree(env: Env, actor = env.agent.actor) {
  const s = await monitoringState(actor);
  return recordConsent(actor, { decision: "AGREED", termsVersion: s.policy.termsVersion }, { ip: "203.0.113.9" });
}

const filesOnDisk = () => {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(storageDir);
  return out;
};

const minutes = (base: Date, m: number) => new Date(base.getTime() + m * 60_000);

describe("monitoring: nothing is captured without current consent", () => {
  it("asks for consent; before agreeing, and after declining, nothing is accepted or kept", async () => {
    const env = await setup();
    const t0 = new Date();
    await checkIn(env.agent.actor, t0);
    let s = await monitoringState(env.agent.actor, t0);
    expect(s).toMatchObject({ monitored: true, consent: "needed", capturing: false, notCapturing: "no_consent" });
    await expect(recordActivityTick(env.agent.actor, tick(), minutes(t0, 1))).rejects.toThrow(/MONITORING_OFF:no_consent/);
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 1))).rejects.toThrow(/MONITORING_OFF/);

    s = await recordConsent(env.agent.actor, { decision: "DECLINED", termsVersion: s.policy.termsVersion });
    expect(s.consent).toBe("declined");
    // Declining still allows working: the person is clocked in, attendance only.
    expect((await myShift(env.agent.actor)).attendance?.checkOutAt).toBeNull();
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 2))).rejects.toThrow(/no_consent/);
    expect(await prisma.activitySample.count({ where: { userId: env.agent.user.id } })).toBe(0);
    expect(await prisma.activityHour.count({ where: { userId: env.agent.user.id } })).toBe(0);
    const status = await consentStatus(env.ownerActor);
    expect(status.find((r) => r.userId === env.agent.user.id)?.consent).toBe("declined");
  });

  it("withdrawing stops capture at once; changed terms ask again", async () => {
    const env = await setup();
    const t0 = new Date();
    await checkIn(env.agent.actor, t0);
    let s = await agree(env);
    expect(s.capturing).toBe(true);
    await uploadScreenshot(env.agent.actor, shot(), {}, t0);
    s = await recordConsent(env.agent.actor, { decision: "WITHDRAWN", termsVersion: s.policy.termsVersion });
    expect(s).toMatchObject({ consent: "withdrawn", capturing: false });
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 20))).rejects.toThrow(/no_consent/);

    await agree(env);
    await updateMonitoringPolicy(env.ownerActor, { ...POLICY, retentionDays: 14 });
    s = await monitoringState(env.agent.actor);
    expect(s).toMatchObject({ consent: "needed", capturing: false });
    await expect(recordConsent(env.agent.actor, { decision: "AGREED", termsVersion: 1 })).rejects.toThrow(/terms just changed/);
    // The decisions are kept, append-only.
    expect(await prisma.monitoringConsent.count({ where: { userId: env.agent.user.id } })).toBe(3);
    await expect(prisma.monitoringConsent.deleteMany({ where: { userId: env.agent.user.id } })).rejects.toThrow(/append-only/);
    await expect(
      prisma.monitoringConsent.updateMany({ where: { userId: env.agent.user.id }, data: { decision: "AGREED" } }),
    ).rejects.toThrow(/append-only/);
  });

  it("applies only to the chosen roles, and only policy managers set it", async () => {
    const env = await setup();
    expect((await monitoringState(env.lead.actor)).monitored).toBe(false);
    expect((await monitoringState(env.lead.actor)).consent).toBe("not_required");
    // Owner, Admin and HR set the policy (monitoring.manage); line roles do not.
    await expect(updateMonitoringPolicy(env.lead.actor, POLICY)).rejects.toThrow(/cannot change/);
    const terms = monitoringTerms(POLICY);
    expect(terms.notCaptured.join(" ")).toMatch(/keystrokes/);
    expect(terms.retention).toMatch(/30 days/);
  });
});

describe("monitoring: nothing is captured outside clocked-in, non-break time", () => {
  it("refuses uploads when clocked out or on a break, and accepts them otherwise", async () => {
    const env = await setup();
    await agree(env);
    const t0 = new Date();
    expect((await monitoringState(env.agent.actor, t0)).notCapturing).toBe("clocked_out");
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, t0)).rejects.toThrow(/clocked_out/);
    await expect(recordActivityTick(env.agent.actor, tick(), t0)).rejects.toThrow(/clocked_out/);

    await checkIn(env.agent.actor, t0);
    await recordActivityTick(env.agent.actor, tick(), minutes(t0, 1));
    await uploadScreenshot(env.agent.actor, shot(), { surface: "Entire screen" }, minutes(t0, 1));
    // Too soon after the previous one.
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 2))).rejects.toThrow(/just saved/);

    const me = await myShift(env.agent.actor);
    const lunch = me.breakTypes.find((b) => b.name === "Lunch")!;
    await setBreak(env.agent.actor, true, minutes(t0, 15), lunch.id);
    expect((await monitoringState(env.agent.actor)).notCapturing).toBe("on_break");
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 20))).rejects.toThrow(/on_break/);
    await expect(recordActivityTick(env.agent.actor, tick(), minutes(t0, 20))).rejects.toThrow(/on_break/);
    await setBreak(env.agent.actor, false, minutes(t0, 40));
    await uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 41));

    await checkOut(env.agent.actor, minutes(t0, 60));
    await expect(uploadScreenshot(env.agent.actor, shot(), {}, minutes(t0, 75))).rejects.toThrow(/clocked_out/);
    expect(await prisma.activitySample.count({ where: { userId: env.agent.user.id } })).toBe(2);
  });

  it("counts activity per hour; time with no screen shared is counted separately", async () => {
    const env = await setup();
    await agree(env);
    const t0 = new Date();
    await checkIn(env.agent.actor, t0);
    await recordActivityTick(env.agent.actor, tick({ activeSeconds: 40, idleSeconds: 20 }), t0);
    await recordActivityTick(env.agent.actor, tick({ sharing: false, activeSeconds: 60, idleSeconds: 0 }), minutes(t0, 1));
    // A tick never claims more time than has passed since the previous one.
    await recordActivityTick(env.agent.actor, tick({ activeSeconds: 150, idleSeconds: 0 }), minutes(t0, 1.5));
    const hours = await prisma.activityHour.findMany({ where: { userId: env.agent.user.id } });
    const sum = (k: "activeSeconds" | "idleSeconds" | "unsharedSeconds") => hours.reduce((n, h) => n + h[k], 0);
    expect(sum("unsharedSeconds")).toBe(60);
    expect(sum("idleSeconds")).toBe(20);
    expect(sum("activeSeconds")).toBeLessThanOrEqual(40 + 30);
  });
});

describe("monitoring: people always see their own captures; others only with a stated reason", () => {
  async function captured() {
    const env = await setup();
    await agree(env);
    const t0 = new Date();
    await checkIn(env.agent.actor, t0);
    await recordActivityTick(env.agent.actor, tick(), t0);
    const { id } = await uploadScreenshot(env.agent.actor, shot(), { surface: "Entire screen" }, t0);
    return { ...env, sampleId: id, t0 };
  }

  it("stores screenshots encrypted and shows them to their owner", async () => {
    const env = await captured();
    for (const f of filesOnDisk()) expect(readFileSync(f).includes(Buffer.from("fake-screenshot-pixels"))).toBe(false);
    const mine = await myActivity(env.agent.actor, {});
    expect(mine.shots.map((s) => s.id)).toContain(env.sampleId);
    expect(mine.score).not.toBeNull();
    const { url } = await screenshotLink(env.agent.actor, env.sampleId, null);
    const u = new URL(url, "http://x");
    const img = await readScreenshot(env.agent.actor, env.sampleId, u.searchParams.get("exp"), u.searchParams.get("sig"));
    expect(img.bytes.equals(JPEG)).toBe(true);
    // The link is bound to its viewer and expires.
    await expect(
      readScreenshot(env.ownerActor, env.sampleId, u.searchParams.get("exp"), u.searchParams.get("sig")),
    ).rejects.toThrow(/Invalid link/);
    await expect(
      readScreenshot(env.agent.actor, env.sampleId, u.searchParams.get("exp"), u.searchParams.get("sig"), minutes(new Date(), 2)),
    ).rejects.toThrow(/expired/);
  });

  it("leads and admins see percentages, not screenshots, unless the policy allows it with a reason", async () => {
    const env = await captured();
    const today = (await myShift(env.agent.actor)).today;
    const report = await activityReport(env.lead.actor, { from: today, to: today });
    expect(report.find((r) => r.userId === env.agent.user.id)).toMatchObject({ consent: "agreed" });
    expect(JSON.stringify(report)).not.toContain(env.sampleId);
    // No grant: no link, for anyone.
    for (const a of [env.lead.actor, env.admin.actor, env.ownerActor])
      await expect(screenshotLink(a, env.sampleId, null)).rejects.toThrow(/not found/);
    // Policy says leads and admins may not open screenshots at all.
    const req = {
      subjectId: env.agent.user.id,
      reason: "DISPUTE",
      details: "Customer says the call was dropped",
      from: today,
      to: today,
    };
    await expect(requestRawAccess(env.lead.actor, req)).rejects.toThrow(/cannot open/);
    await expect(requestRawAccess(env.admin.actor, req)).rejects.toThrow(/cannot open/);
    await expect(requestRawAccess(env.agent.actor, { ...req, subjectId: env.lead.user.id })).rejects.toThrow(/cannot open/);
    await expect(requestRawAccess(env.ownerActor, { ...req, details: "short" })).rejects.toThrow(/reason/);
  });

  it("a reasoned view is recorded and shown to the person, and the grant expires", async () => {
    const env = await captured();
    await updateMonitoringPolicy(env.ownerActor, { ...POLICY, rawAccessLeads: true });
    const today = (await myShift(env.agent.actor)).today;
    const { grantId } = await requestRawAccess(env.lead.actor, {
      subjectId: env.agent.user.id,
      reason: "PERFORMANCE_REVIEW",
      details: "Monthly review of call handling",
      from: today,
      to: today,
    });
    // The person is told at once; the notification holds no screenshot or activity data.
    const notes = recorder.events.filter((e) => e.event === "notification" && e.target === `user:${env.agent.user.id}`);
    expect(notes).toHaveLength(1);
    expect(JSON.stringify(notes[0])).not.toContain(env.sampleId);
    const list = await grantScreenshots(env.lead.actor, grantId);
    expect(list.map((s) => s.id)).toEqual([env.sampleId]);
    const { url } = await screenshotLink(env.lead.actor, env.sampleId, grantId);
    expect(url).toContain(env.sampleId);
    // Another lead cannot reuse the grant.
    await expect(screenshotLink(env.admin.actor, env.sampleId, grantId)).rejects.toThrow(/not found/);
    const mine = await myActivity(env.agent.actor, {});
    expect(mine.viewedBy).toHaveLength(1);
    expect(mine.viewedBy[0]).toMatchObject({
      reason: "PERFORMANCE_REVIEW",
      details: "Monthly review of call handling",
      screenshotsOpened: 1,
    });
    await expect(screenshotLink(env.lead.actor, env.sampleId, grantId, minutes(new Date(), 25 * 60))).rejects.toThrow(
      /not found/,
    );
    await expect(prisma.rawAccessView.deleteMany({})).rejects.toThrow(/append-only/);
  });

  it("deletes screenshots after the retention period but keeps the hourly totals", async () => {
    const env = await captured();
    const before = filesOnDisk().length;
    expect(await deleteExpiredScreenshots(minutes(new Date(), 29 * 24 * 60))).toBe(0);
    expect(await deleteExpiredScreenshots(minutes(new Date(), 31 * 24 * 60))).toBeGreaterThanOrEqual(1);
    expect(await prisma.activitySample.count({ where: { id: env.sampleId } })).toBe(0);
    expect(filesOnDisk().length).toBeLessThan(before);
    expect(await prisma.activityHour.count({ where: { userId: env.agent.user.id } })).toBeGreaterThan(0);
  });
});

describe("attendance: break types and payroll export", () => {
  it("copies the break type, flags breaks over the limit and counts paid breaks as work", async () => {
    const env = await setup({ enabled: false });
    const types = await saveBreakType(env.ownerActor, null, { name: "Prayer", paid: true, maxMinutes: 15 });
    const prayer = types.find((t) => t.name === "Prayer")!;
    await expect(saveBreakType(env.agent.actor, null, { name: "Nap", paid: true, maxMinutes: 60 })).rejects.toThrow(/Only/);
    const t0 = new Date(Date.now() - 4 * 3600_000);
    await checkIn(env.agent.actor, t0);
    await setBreak(env.agent.actor, true, minutes(t0, 60), prayer.id);
    let me = await setBreak(env.agent.actor, false, minutes(t0, 80));
    expect(me.attendance).toMatchObject({ paidBreakMinutes: 20, overLimitBreaks: 1 });
    const lunch = me.breakTypes.find((t) => t.name === "Lunch")!;
    await setBreak(env.agent.actor, true, minutes(t0, 120), lunch.id);
    me = await setBreak(env.agent.actor, false, minutes(t0, 150));
    await checkOut(env.agent.actor, minutes(t0, 240));
    const day = (await myShift(env.agent.actor)).today;
    const csv = await attendanceCsv(env.ownerActor, { from: addDaysIso(day, -1), to: day });
    const [header, row] = csv.replace(/^﻿/, "").trim().split(/\r?\n/);
    const cells = (line: string) =>
      [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((m) => m[1]!.replace(/^"|"$/g, "").replace(/""/g, '"'));
    const cols = cells(header!);
    const values = cells(row!);
    const val = (name: string) => values[cols.indexOf(name)];
    expect(val("Paid break minutes")).toBe("20");
    expect(val("Unpaid break minutes")).toBe("30");
    expect(val("Breaks over limit")).toBe("1");
    expect(val("Worked minutes")).toBe("210");
  });
});

function addDaysIso(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
