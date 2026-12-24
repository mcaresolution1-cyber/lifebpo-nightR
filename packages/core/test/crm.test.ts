import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma, type CrmRole } from "@teamhub/db";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activateCrm,
  addComment,
  assignWriter,
  bootstrapCrmSuperAdmin,
  type CrmActor,
  createLead,
  createRecordingPublisher,
  crmGate,
  crmOverview,
  crmLeaderboard,
  dncLink,
  exportLeadPdf,
  exportLeadsCsv,
  getLead,
  grantCrmAccess,
  leadAudience,
  listCrmMembers,
  listLeads,
  LocalDiskStorage,
  lockCrm,
  readDnc,
  recordOutcome,
  regenerateCrmCode,
  resetCrmPin,
  crmNeedsSuperAdmin,
  reopenLead,
  requireCrm,
  returnToCloser,
  revealSecret,
  saveCarrier,
  saveLead,
  savePlan,
  setCrmMemberStatus,
  setRealtimePublisher,
  setStorage,
  submitLead,
  unlockCrm,
  updateCrmSettings,
  uploadDnc,
  validRouting,
  verifyAuditChain,
  callbackLead,
  listCarriers,
  missingForSubmit,
  listQuestions,
  saveQuestion,
  deleteQuestion,
  moveQuestion,
  copyQuestions,
  deletePlan,
  deleteCarrier,
  movePlan,
  STANDARD_CARRIERS,
  productLabel,
  acceptPendingInvites,
  agencyBySlug,
  agencyPeople,
  changeMemberRole,
  createInvite,
  findUsableInvite,
  isAllowedEmail,
  listAgencies,
  listMembers,
  loadActor,
  inviteAgencyMember,
  saveAgency,
  updateAgencyMember,
} from "../src/index";
import { addMember, makeUser, makeWorkspace } from "./helpers";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

let recorder = createRecordingPublisher();

beforeAll(() => {
  setStorage(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "crm-test-"))));
});

beforeEach(() => {
  recorder = createRecordingPublisher();
  setRealtimePublisher(recorder.publisher);
});

async function setup() {
  const { ws, owner, ownerActor } = await makeWorkspace();
  const teamA = await prisma.team.create({ data: { workspaceId: ws.id, kind: "CAMPAIGN", name: "Medicare A" } });
  const teamB = await prisma.team.create({ data: { workspaceId: ws.id, kind: "CAMPAIGN", name: "Medicare B" } });
  const { code } = await bootstrapCrmSuperAdmin(ownerActor);
  await activateCrm(ownerActor, "s-owner", { code, pin: "482913" });
  const superAdmin = await requireCrm(ownerActor, "s-owner");

  async function person(role: CrmRole, teamId: string | null = teamA.id, by: CrmActor = superAdmin) {
    const { user, actor } = await addMember(ws.id, ws.slug, "AGENT");
    const { code: c } = await grantCrmAccess(by, { userId: user.id, role, teamId });
    await activateCrm(actor, `s-${user.id}`, { code: c, pin: "582047" });
    return { user, actor, crm: await requireCrm(actor, `s-${user.id}`) };
  }
  const admin = await person("ADMIN");
  const leader = await person("LEADER");
  const leaderB = await person("LEADER", teamB.id);
  const closer = await person("CLOSER");
  const closer2 = await person("CLOSER");
  const closerB = await person("CLOSER", teamB.id);
  const writer = await person("WRITER");
  const writer2 = await person("WRITER");
  // Closers choose a writing agent as they submit; tests submit to this one and then (re)assign as they need.
  const intake = await person("WRITER");
  await saveCarrier(superAdmin, { name: "Mutual Example" });
  const carrier = (await listCarriers(superAdmin)).find((c) => c.name === "Mutual Example")!;
  await savePlan(superAdmin, { carrierId: carrier.id, name: "Final Expense Level", planType: "Level" });
  const plan = (await listCarriers(superAdmin)).find((c) => c.name === "Mutual Example")!.plans[0]!;
  return {
    ws,
    owner,
    ownerActor,
    superAdmin,
    admin,
    leader,
    leaderB,
    closer,
    closer2,
    closerB,
    writer,
    writer2,
    intake,
    carrier,
    plan,
    teamA,
    teamB,
  };
}

type Env = Awaited<ReturnType<typeof setup>>;

// Each application needs its own phone number too (one application per phone number).
let phoneSerial = 0;
const nextPhone = () => `(555) 2${String(phoneSerial++ % 100).padStart(2, "0")}-2030`;

function fullForm(env: Env, phone = nextPhone()) {
  return {
    customer: {
      fullName: "Jane Example",
      phone,
      email: "jane@example.test",
      birthState: "TX",
      address: "1 Test Street",
      city: "Austin",
      state: "TX",
      zip: "73301",
      height: "5'6\"",
      weight: "150",
      smoker: "NO",
    },
    doctor: { name: "Dr. Test", phone: "", clinic: "", clinicAddress: "" },
    beneficiaries: [{ fullName: "John Example", relationship: "Spouse", phone: "", address: "" }],
    plan: { carrierId: env.carrier.id, planId: env.plan.id, planType: "Level", faceAmount: "10,000", monthlyPremium: "45.50" },
    banking: {
      bankName: "Test Bank",
      accountTitle: "Jane Example",
      bankAddress: "",
      accountType: "CHECKING",
      draftDate: "01/15/2027",
      futureDraftDate: "",
    },
    comments: "",
  };
}

const SECRETS = {
  ssn: "123-45-6789",
  dob: "03/04/1950",
  medical: "Hypertension; lisinopril",
  routing: "011000015",
  account: "12345678",
};

// Each application needs its own SSN (one application per SSN). The first one in each test uses SECRETS.ssn.
let ssnSerial = 0;
const nextSsn = () => `${200 + (ssnSerial++ % 400)}-45-6789`;
const usedFixedSsn = new WeakSet<Env>();
function ssnFor(env: Env) {
  if (usedFixedSsn.has(env)) return nextSsn();
  usedFixedSsn.add(env);
  return SECRETS.ssn;
}

/** A submitted application by `closer`. */
async function submitted(env: Env, closer: CrmActor = env.closer.crm, ssn = ssnFor(env)) {
  const { id } = await createLead(closer);
  let { version } = await saveLead(closer, id, { version: 1, form: fullForm(env), secrets: { ...SECRETS, ssn } });
  ({ version } = await uploadDnc(closer, id, Readable.from(PNG)));
  await submitLead(closer, id, { version, writerId: env.intake.user.id });
  return id;
}

describe("CRM access: codes, PIN, lockout", () => {
  it("people without a key get a clear answer; assigning a key tells their open page right away", async () => {
    const env = await setup();
    const { user, actor } = await addMember(env.ws.id, env.ws.slug, "AGENT");
    expect((await crmGate(actor, "dev1")).state).toBe("none");
    await expect(activateCrm(actor, "dev1", { code: "ABCD-EFGH-JKLM", pin: "735190" })).rejects.toThrow(
      /No access key has been assigned to you yet/,
    );
    await expect(requireCrm(actor, "dev1")).rejects.toThrow(/not found/i);
    recorder.events.length = 0;
    const { code } = await grantCrmAccess(env.admin.crm, { userId: user.id, role: "CLOSER" });
    await new Promise((r) => setTimeout(r, 20));
    expect(recorder.events).toContainEqual(expect.objectContaining({ event: "crm:access", target: `user:${user.id}` }));
    expect((await crmGate(actor, "dev1")).state).toBe("activate");
    await activateCrm(actor, "dev1", { code, pin: "735190" });
    expect((await crmGate(actor, "dev1")).state).toBe("open");
  });

  it("activates with the person's own code and PIN; the code works once", async () => {
    const env = await setup();
    const { user, actor } = await addMember(env.ws.id, env.ws.slug, "AGENT");
    const { code } = await grantCrmAccess(env.admin.crm, { userId: user.id, role: "CLOSER" });
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect((await crmGate(actor, "dev1")).state).toBe("activate");
    await expect(requireCrm(actor, "dev1")).rejects.toThrow("CRM_LOCKED");
    await expect(activateCrm(actor, "dev1", { code, pin: "123456" })).rejects.toThrow(/harder to guess/);
    await activateCrm(actor, "dev1", { code: code.toLowerCase().replace(/-/g, ""), pin: "735190" });
    expect((await crmGate(actor, "dev1")).state).toBe("open");
    // Stored hashed, not in clear; the code is consumed.
    const m = await prisma.crmMember.findFirstOrThrow({ where: { userId: user.id } });
    expect(m.codeHash).toBeNull();
    expect(m.pinHash).not.toContain("735190");
    await expect(activateCrm(actor, "dev1", { code, pin: "735190" })).rejects.toThrow(/already set up/);
  });

  it("asks for the PIN on a new device and after the idle timeout", async () => {
    const env = await setup();
    const a = env.closer.actor;
    expect((await crmGate(a, "another-device")).state).toBe("pin");
    await unlockCrm(a, "another-device", { pin: "582047" });
    expect((await crmGate(a, "another-device")).state).toBe("open");
    const later = new Date(Date.now() + 31 * 60_000);
    expect((await crmGate(a, "another-device", later)).state).toBe("pin");
    await expect(requireCrm(a, "another-device", later)).rejects.toThrow("CRM_LOCKED");
    await lockCrm(a, "another-device");
    expect((await crmGate(a, "another-device")).state).toBe("pin");
  });

  it("locks after 5 wrong attempts until an admin issues a new code", async () => {
    const env = await setup();
    const a = env.closer.actor;
    for (let i = 0; i < 4; i++) await expect(unlockCrm(a, "x", { pin: "000001" })).rejects.toThrow(/not right/);
    await expect(unlockCrm(a, "x", { pin: "000001" })).rejects.toThrow(/locked/);
    await expect(unlockCrm(a, "x", { pin: "582047" })).rejects.toThrow(/locked/);
    expect((await crmGate(a, "x")).state).toBe("locked");
    const m = await prisma.crmMember.findFirstOrThrow({ where: { userId: env.closer.user.id } });
    const { code } = await regenerateCrmCode(env.admin.crm, m.id);
    await activateCrm(a, "x", { code, pin: "915372" });
    expect((await crmGate(a, "x")).state).toBe("open");
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: env.ws.id } })).map((l) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining(["crm.pin_failed", "crm.locked", "crm.code_regenerated", "crm.activated", "crm.access_granted"]),
    );
    expect(await verifyAuditChain(env.ws.id)).toBeNull();
  });

  it("a wrong PIN is shown and audited, and the form can try again; a right PIN logs crm.unlocked (QA 10 Dec)", async () => {
    const env = await setup();
    const a = env.ownerActor;
    await expect(unlockCrm(a, "dev2", { pin: "135792" })).rejects.toThrow(/PIN is not right\. 4 tries left/);
    await unlockCrm(a, "dev2", { pin: "482913" });
    expect((await crmGate(a, "dev2")).state).toBe("open");
    const logs = await prisma.auditLog.findMany({
      where: { workspaceId: env.ws.id, action: { in: ["crm.pin_failed", "crm.unlocked"] } },
      orderBy: { createdAt: "asc" },
    });
    const m = await prisma.crmMember.findFirstOrThrow({ where: { userId: env.owner.id } });
    expect(logs.map((l) => [l.action, l.actorId, l.targetType, l.targetId, l.meta])).toEqual([
      ["crm.pin_failed", env.owner.id, "crm_member", m.id, { attempts: 1 }],
      ["crm.unlocked", env.owner.id, "crm_member", m.id, {}],
    ]);
    expect(m.failedAttempts).toBe(0);
  });

  it("text that is not a 6-digit PIN (a browser-filled password) is refused with a reason and audited, not counted", async () => {
    const env = await setup();
    const a = env.ownerActor;
    await expect(unlockCrm(a, "dev3", { pin: "Demo-Password-123" })).rejects.toThrow(/exactly 6 digits.*saved password/);
    await expect(unlockCrm(a, "dev3", { pin: "" })).rejects.toThrow(/exactly 6 digits/);
    const logs = await prisma.auditLog.findMany({ where: { workspaceId: env.ws.id, action: "crm.pin_failed" } });
    expect(logs.map((l) => l.meta)).toEqual([
      { attempts: 0, reason: "not_6_digits" },
      { attempts: 0, reason: "not_6_digits" },
    ]);
    // The value itself is never written anywhere.
    expect(JSON.stringify(logs)).not.toContain("Demo-Password");
    expect((await prisma.crmMember.findFirstOrThrow({ where: { userId: env.owner.id } })).failedAttempts).toBe(0);
    await unlockCrm(a, "dev3", { pin: "482913" });
  });

  it("after 5 wrong PINs the lockout says so and the person resets the PIN after re-authenticating", async () => {
    const env = await setup();
    const a = env.ownerActor;
    for (let i = 0; i < 4; i++) await expect(unlockCrm(a, "dev4", { pin: "000001" })).rejects.toThrow(/not right/);
    await expect(unlockCrm(a, "dev4", { pin: "000001" })).rejects.toThrow(/locked.*Forgot your PIN/);
    await expect(unlockCrm(a, "dev4", { pin: "482913" })).rejects.toThrow(/locked.*Forgot your PIN/);
    expect((await crmGate(a, "dev4")).state).toBe("locked");
    // The Owner is never shut out: their normal sign-in (checked by the web route) lets them choose a new PIN.
    await expect(resetCrmPin(a, "dev4", { pin: "111111" }, "password")).rejects.toThrow(/harder to guess/);
    await resetCrmPin(a, "dev4", { pin: "604817" }, "password");
    expect((await crmGate(a, "dev4")).state).toBe("open");
    // Other devices are locked; the old PIN no longer works.
    expect((await crmGate(a, "s-owner")).state).toBe("pin");
    await expect(unlockCrm(a, "s-owner", { pin: "482913" })).rejects.toThrow(/not right/);
    await unlockCrm(a, "s-owner", { pin: "604817" });
    const reset = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: env.ws.id, action: "crm.pin_reset" } });
    expect(reset.meta).toEqual({ reauth: "password", wasLocked: true });
    expect(await verifyAuditChain(env.ws.id)).toBeNull();
  });

  it("a suspended person cannot reset their own PIN; a pending person needs their access code", async () => {
    const env = await setup();
    const m = await prisma.crmMember.findFirstOrThrow({ where: { userId: env.writer.user.id } });
    await setCrmMemberStatus(env.admin.crm, m.id, "SUSPENDED");
    await expect(resetCrmPin(env.writer.actor, "d", { pin: "604817" }, "password")).rejects.toThrow(/suspended/);
    const { user, actor } = await addMember(env.ws.id, env.ws.slug, "AGENT");
    await grantCrmAccess(env.admin.crm, { userId: user.id, role: "CLOSER" });
    await expect(resetCrmPin(actor, "d", { pin: "604817" }, "password")).rejects.toThrow(/access code/);
  });

  it("an Owner whose own Super Admin setup code was lost can issue a new one", async () => {
    const { ws, owner, ownerActor } = await makeWorkspace();
    await bootstrapCrmSuperAdmin(ownerActor);
    expect(await crmNeedsSuperAdmin(ws.id, owner.id)).toBe(true);
    const { code } = await bootstrapCrmSuperAdmin(ownerActor);
    await activateCrm(ownerActor, "s", { code, pin: "482913" });
    expect(await crmNeedsSuperAdmin(ws.id, owner.id)).toBe(false);
    await expect(bootstrapCrmSuperAdmin(ownerActor)).rejects.toThrow(/already has/);
  });

  it("revoking or suspending ends CRM sessions immediately", async () => {
    const env = await setup();
    const m = await prisma.crmMember.findFirstOrThrow({ where: { userId: env.writer.user.id } });
    await setCrmMemberStatus(env.admin.crm, m.id, "SUSPENDED");
    await expect(requireCrm(env.writer.actor, `s-${env.writer.user.id}`)).rejects.toThrow("CRM_LOCKED");
    expect(recorder.events).toContainEqual(
      expect.objectContaining({ target: `user:${env.writer.user.id}`, event: "crm:access" }),
    );
    await setCrmMemberStatus(env.admin.crm, m.id, "ACTIVE");
    await unlockCrm(env.writer.actor, "s2", { pin: "582047" });
    await setCrmMemberStatus(env.admin.crm, m.id, "REVOKED");
    // Revoked: the CRM does not exist for them.
    await expect(requireCrm(env.writer.actor, "s2")).rejects.toThrow(/Not found/);
    expect((await crmGate(env.writer.actor, "s2")).state).toBe("none");
  });

  it("people without CRM access cannot reach it, whatever their workspace role", async () => {
    const env = await setup();
    const { actor } = await addMember(env.ws.id, env.ws.slug, "ADMIN");
    await expect(requireCrm(actor, "s")).rejects.toThrow(/Not found/);
    await expect(unlockCrm(actor, "s", { pin: "123456" })).rejects.toThrow(/Not found/);
    // The workspace owner can only bootstrap while there is no Super Admin.
    await expect(bootstrapCrmSuperAdmin(env.ownerActor)).rejects.toThrow(/already has/);
  });

  it("only a Super Admin manages Admins and Super Admins; admins manage closers and writers", async () => {
    const env = await setup();
    const { user } = await addMember(env.ws.id, env.ws.slug, "AGENT");
    await expect(grantCrmAccess(env.admin.crm, { userId: user.id, role: "ADMIN" })).rejects.toThrow(/Super Admin/);
    await expect(grantCrmAccess(env.admin.crm, { userId: user.id, role: "LEADER" })).rejects.toThrow(/Super Admin/);
    await expect(grantCrmAccess(env.leader.crm, { userId: user.id, role: "CLOSER" })).rejects.toThrow(/permission/);
    await expect(grantCrmAccess(env.closer.crm, { userId: user.id, role: "CLOSER" })).rejects.toThrow(/permission/);
    await expect(grantCrmAccess(env.writer.crm, { userId: user.id, role: "CLOSER" })).rejects.toThrow(/permission/);
    await grantCrmAccess(env.admin.crm, { userId: user.id, role: "WRITER" });
    const { user: other } = await addMember(env.ws.id, env.ws.slug, "AGENT");
    await grantCrmAccess(env.superAdmin, { userId: other.id, role: "ADMIN" });
    const adminRow = await prisma.crmMember.findFirstOrThrow({ where: { userId: other.id } });
    await expect(regenerateCrmCode(env.admin.crm, adminRow.id)).rejects.toThrow(/Super Admin/);
    await expect(setCrmMemberStatus(env.admin.crm, adminRow.id, "REVOKED")).rejects.toThrow(/Super Admin/);
    const own = await prisma.crmMember.findFirstOrThrow({ where: { userId: env.admin.user.id } });
    await expect(setCrmMemberStatus(env.admin.crm, own.id, "REVOKED")).rejects.toThrow(/own/);
    await regenerateCrmCode(env.superAdmin, adminRow.id);
    await expect(listCrmMembers(env.closer.crm)).rejects.toThrow(/permission/);
    await expect(listCrmMembers(env.writer.crm)).rejects.toThrow(/permission/);
    await expect(updateCrmSettings(env.leader.crm, { idleMinutes: 10 })).rejects.toThrow(/permission/);
    await expect(saveCarrier(env.closer.crm, { name: "X" })).rejects.toThrow(/permission/);
  });
});

describe("CRM leads: the permission table", () => {
  it("encrypts sensitive fields at rest and masks them by default", async () => {
    const env = await setup();
    const id = await submitted(env);
    const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
    const raw = JSON.stringify(row);
    for (const v of ["123456789", "011000015", "12345678", "Hypertension", "1950"]) expect(raw).not.toContain(v);
    expect(row.ssnLast4).toBe("6789");
    expect(id).toMatch(/^FE-\d{8}-[0-9A-F]{12}$/);
    const d = await getLead(env.admin.crm, id);
    expect(d.masks).toMatchObject({ ssn: "•••• 6789", routing: "•••• 0015", account: "•••• 5678", medical: "Hidden" });
    expect(d.age).toBeGreaterThan(70);
    expect(JSON.stringify(d)).not.toContain("123456789");
    // The stored file is encrypted too.
    expect(row.dncType).toBe("image/png");
    const { value } = await revealSecret(env.admin.crm, id, "ssn");
    expect(value).toBe("123456789");
    const events = await prisma.leadEvent.findMany({ where: { leadId: id, kind: "revealed" } });
    expect(events).toHaveLength(1);
  });

  it("closer: own leads only, summary after submit, full again when returned", async () => {
    const env = await setup();
    const id = await submitted(env);
    const mine = await getLead(env.closer.crm, id);
    expect(mine.limited).toBe(true);
    expect(mine.form).toBeNull();
    expect(mine.masks).toBeNull();
    expect(mine.carrier).toBeNull();
    await expect(saveLead(env.closer.crm, id, { version: mine.version, form: fullForm(env) })).rejects.toThrow(/locked/);
    await expect(revealSecret(env.closer.crm, id, "ssn")).rejects.toThrow(/permission/);
    await expect(getLead(env.closer2.crm, id)).rejects.toThrow(/not found/i);
    await expect(assignWriter(env.closer.crm, id, { writerId: env.writer.user.id })).rejects.toThrow(/permission/);
    await expect(recordOutcome(env.closer.crm, id, { status: "VERIFIED" })).rejects.toThrow(/cannot/);
    await expect(exportLeadPdf(env.closer.crm, id)).rejects.toThrow(/permission/);
    await expect(exportLeadsCsv(env.closer.crm, { ids: [id] })).rejects.toThrow(/cannot download/);
    expect((await listLeads(env.closer2.crm, {})).leads).toHaveLength(0);

    await assignWriter(env.leader.crm, id, { writerId: env.writer.user.id });
    // A lead goes back only once the writing agent has marked a status (not while Awaiting review).
    expect((await getLead(env.writer.crm, id)).rights.returnToCloser).toBe(false);
    await expect(returnToCloser(env.writer.crm, id, { reason: "Beneficiary DOB missing" })).rejects.toThrow(
      /Mark a status on this application first/,
    );
    await recordOutcome(env.writer.crm, id, { status: "UNABLE_TO_CONTACT" });
    await returnToCloser(env.writer.crm, id, { reason: "Beneficiary DOB missing" });
    const back = await getLead(env.closer.crm, id);
    expect(back.limited).toBe(false);
    expect(back.returnReason).toBe("Beneficiary DOB missing");
    expect(back.rights.submit).toBe(true);
    await submitLead(env.closer.crm, id, { version: back.version });
    const after = await getLead(env.closer.crm, id);
    expect(after.limited).toBe(true);
    expect(after.writer?.id).toBe(env.writer.user.id); // back to the same writing agent
    expect((await getLead(env.writer.crm, id)).returned).toBe(false);
  });

  it("writers see only assigned leads; leaders only their team; admins everything", async () => {
    const env = await setup();
    const a = await submitted(env);
    const b = await submitted(env, env.closerB.crm);
    await expect(getLead(env.writer.crm, a)).rejects.toThrow(/not found/i);
    await assignWriter(env.admin.crm, a, { writerId: env.writer.user.id });
    expect((await getLead(env.writer.crm, a)).rights).toMatchObject({
      view: "full",
      outcome: true,
      assign: false,
      download: false,
      reopen: false,
    });
    await expect(getLead(env.writer2.crm, a)).rejects.toThrow(/not found/i);
    await expect(assignWriter(env.writer.crm, a, { writerId: env.writer2.user.id })).rejects.toThrow(/permission/);
    await expect(exportLeadPdf(env.writer.crm, a)).rejects.toThrow(/permission/);

    await expect(getLead(env.leader.crm, b)).rejects.toThrow(/not found/i);
    await expect(assignWriter(env.leader.crm, b, { writerId: env.writer.user.id })).rejects.toThrow(/not found/i);
    expect((await listLeads(env.leader.crm, {})).leads.map((l) => l.id)).toEqual([a]);
    expect((await listLeads(env.leaderB.crm, {})).leads.map((l) => l.id)).toEqual([b]);
    expect((await listLeads(env.admin.crm, {})).leads.map((l) => l.id).sort()).toEqual([a, b].sort());
    await expect(exportLeadsCsv(env.leader.crm, { ids: [a, b] })).rejects.toThrow(/cannot download/);
    const csv = await exportLeadsCsv(env.leader.crm, { ids: [a] });
    expect(csv.csv).toContain("****6789");
    expect(csv.csv).not.toContain("123456789");
    await expect(exportLeadsCsv(env.admin.crm, { ids: [a], includeSensitive: true })).rejects.toThrow(/Super Admin/);
    expect((await exportLeadsCsv(env.superAdmin, { ids: [a], includeSensitive: true })).csv).toContain("123456789");
    const pdf = await exportLeadPdf(env.leader.crm, a);
    expect(pdf.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.pdf.toString("latin1")).toContain("CONFIDENTIAL - exported by");
    expect(pdf.pdf.toString("latin1")).not.toContain("123456789");
  });

  it("CSV neutralises spreadsheet formulas", async () => {
    const env = await setup();
    const { id } = await createLead(env.closer.crm);
    const form = fullForm(env);
    form.customer.fullName = '=HYPERLINK("http://x")';
    await saveLead(env.closer.crm, id, { version: 1, form });
    const { csv } = await exportLeadsCsv(env.admin.crm, { ids: [id] });
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
  });

  it("writing agents cannot create applications", async () => {
    const env = await setup();
    await expect(createLead(env.writer.crm)).rejects.toThrow(/cannot create/);
  });

  it("refuses silent overwrites (version check) and shows who is editing", async () => {
    const env = await setup();
    const { id } = await createLead(env.closer.crm);
    const first = await saveLead(env.closer.crm, id, { version: 1, form: fullForm(env) });
    await expect(saveLead(env.leader.crm, id, { version: 1, form: fullForm(env) })).rejects.toThrow(/changed/);
    const seen = await getLead(env.leader.crm, id);
    expect(seen.editing?.id).toBe(env.closer.user.id);
    await saveLead(env.leader.crm, id, { version: first.version, form: fullForm(env) });
  });

  it("submit lists missing fields", async () => {
    const env = await setup();
    const { id } = await createLead(env.closer.crm);
    await expect(submitLead(env.closer.crm, id, { version: 1 })).rejects.toThrow(/DNC screenshot.*Full legal name/);
    expect(validRouting("011000015")).toBe(true);
    expect(validRouting("011000016")).toBe(false);
  });

  it("one application per phone number: a number already in the CRM is refused, however it is typed", async () => {
    const env = await setup();
    const { id: first } = await createLead(env.closer.crm);
    await saveLead(env.closer.crm, first, { version: 1, form: fullForm(env, "(555) 010-2030") });
    const { id: second } = await createLead(env.closer2.crm);
    const r = await saveLead(env.closer2.crm, second, {
      version: 1,
      form: fullForm(env, "+1 555-010-2030"),
      secrets: { ...SECRETS, ssn: nextSsn() },
    });
    expect(r.duplicate).toEqual({ phone: first, ssn: null });
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: second } });
    expect(lead).toMatchObject({ phoneIndex: null, phoneLast4: null, clientName: "Jane Example" });
    expect((lead.details as { customer: { phone: string } }).customer.phone).toBe("");
    const { version } = await uploadDnc(env.closer2.crm, second, Readable.from(PNG));
    await expect(submitLead(env.closer2.crm, second, { version })).rejects.toThrow(/Phone number/);
    // A different number goes through, and re-saving the lead's own number is not a duplicate.
    const ok = await saveLead(env.closer2.crm, second, { version, form: fullForm(env, "(555) 010-2031") });
    const again = await saveLead(env.closer2.crm, second, { version: ok.version, form: fullForm(env, "555.010.2031") });
    expect([ok.duplicate.phone, again.duplicate.phone]).toEqual([null, null]);
    await submitLead(env.closer2.crm, second, { version: again.version, writerId: env.intake.user.id });
    // The database refuses a second copy even if the check is skipped.
    const { phoneIndex } = await prisma.lead.findUniqueOrThrow({ where: { id: first } });
    await expect(prisma.lead.update({ where: { id: second }, data: { phoneIndex } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("one application per SSN: a SSN already in the CRM is refused, whoever has it", async () => {
    const env = await setup();
    const first = await submitted(env, env.closer.crm, "321-54-9876");
    // Another closer, typed differently: refused, the rest of the form is still saved.
    const { id: second } = await createLead(env.closer2.crm);
    const r = await saveLead(env.closer2.crm, second, {
      version: 1,
      form: fullForm(env),
      secrets: { ...SECRETS, ssn: "321549876" },
    });
    expect(r.duplicate.ssn).toBe(first);
    expect(r.secretOk.ssn).toBe(false);
    expect(r.masks.ssn).toBe("");
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: second } });
    expect(lead.ssnIndex).toBeNull();
    expect(lead.clientName).toBe("Jane Example");
    const events = await prisma.leadEvent.findMany({ where: { leadId: second, kind: "edited" } });
    expect(events.flatMap((e) => (e.meta as { fields: string[] }).fields)).not.toContain("ssn");
    // It cannot be submitted without a SSN of its own.
    let { version } = await uploadDnc(env.closer2.crm, second, Readable.from(PNG));
    await expect(submitLead(env.closer2.crm, second, { version })).rejects.toThrow(/SSN/);
    // The same closer cannot repeat their own lead either, even from a draft or after it closed.
    await assignWriter(env.leader.crm, first, { writerId: env.writer.user.id });
    await recordOutcome(env.writer.crm, first, { status: "NOT_INTERESTED" });
    const { id: third } = await createLead(env.closer.crm);
    expect(
      (await saveLead(env.closer.crm, third, { version: 1, form: fullForm(env), secrets: { ssn: "321-54-9876" } })).duplicate.ssn,
    ).toBe(first);
    // A new SSN goes through; saving the lead's own SSN again is not a duplicate.
    ({ version } = await saveLead(env.closer2.crm, second, {
      version: version,
      form: fullForm(env),
      secrets: { ssn: "322-54-9876" },
    }));
    const again = await saveLead(env.closer2.crm, second, { version, form: fullForm(env), secrets: { ssn: "322-54-9876" } });
    expect(again.duplicate.ssn).toBeNull();
    await submitLead(env.closer2.crm, second, { version: again.version, writerId: env.intake.user.id });
    // The database refuses a second copy even if the check is skipped.
    await expect(
      prisma.lead.update({
        where: { id: third },
        data: { ssnIndex: (await prisma.lead.findUniqueOrThrow({ where: { id: first } })).ssnIndex },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("follow-ups need a time and create a reminder; final statuses only reopen by admins", async () => {
    const env = await setup();
    const id = await submitted(env);
    await assignWriter(env.leader.crm, id, { writerId: env.writer.user.id });
    await expect(recordOutcome(env.writer.crm, id, { status: "CALL_AGAIN" })).rejects.toThrow(/follow-up/);
    const at = new Date(Date.now() + 3600_000).toISOString();
    await recordOutcome(env.writer.crm, id, { status: "CALL_AGAIN", at });
    const rem = await prisma.reminder.findFirstOrThrow({ where: { userId: env.writer.user.id } });
    expect(rem.text).toBe(`Follow up on lead ${id} (Call again)`);
    await recordOutcome(env.writer.crm, id, { status: "NOT_INTERESTED" });
    expect(await prisma.reminder.count({ where: { userId: env.writer.user.id, nextRunAt: { not: null } } })).toBe(0);
    const final = await getLead(env.writer.crm, id);
    expect(final.rights).toMatchObject({ edit: false, outcome: false, returnToCloser: false, reopen: false });
    await expect(reopenLead(env.leader.crm, id, { reason: "Customer called back" })).rejects.toThrow(/permission/);
    await reopenLead(env.admin.crm, id, { reason: "Customer called back" });
    expect((await getLead(env.admin.crm, id)).status).toBe("CALL_AGAIN");
    // Immutable audit trail.
    await expect(prisma.leadEvent.updateMany({ where: { leadId: id }, data: { note: "x" } })).rejects.toThrow(/append-only/);
    await expect(prisma.leadEvent.deleteMany({ where: { leadId: id } })).rejects.toThrow(/append-only/);
  });

  it("closer callback keeps the partial application with a time", async () => {
    const env = await setup();
    const { id } = await createLead(env.closer.crm);
    const at = new Date(Date.now() + 7200_000).toISOString();
    await callbackLead(env.closer.crm, id, { version: 1, at });
    const d = await getLead(env.closer.crm, id);
    expect(d.status).toBe("CALLBACK");
    expect(d.rights.edit).toBe(true);
  });

  it("the DNC screenshot opens only through a short-lived link for that person", async () => {
    const env = await setup();
    const id = await submitted(env);
    await expect(uploadDnc(env.admin.crm, id, Readable.from(Buffer.from("not an image")))).rejects.toThrow(/PNG, JPG or WebP/);
    const link = await dncLink(env.admin.crm, id);
    const u = new URL(link.url, "http://x");
    const file = await readDnc(env.admin.crm, id, u.searchParams.get("exp"), u.searchParams.get("sig"));
    expect(file.bytes.equals(PNG)).toBe(true);
    await expect(readDnc(env.leader.crm, id, u.searchParams.get("exp"), u.searchParams.get("sig"))).rejects.toThrow(
      /Invalid link/,
    );
    await expect(
      readDnc(env.admin.crm, id, u.searchParams.get("exp"), u.searchParams.get("sig"), new Date(Date.now() + 120_000)),
    ).rejects.toThrow(/expired/);
    await expect(dncLink(env.closer.crm, id)).rejects.toThrow(/Not found/);
    const stored = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(stored.dncKey).toBeTruthy();
  });
});

describe("CRM carriers: primary and backup", () => {
  const LEGACY = [
    "Citizens/CICA Life Standard (Level)",
    "Citizens/CICA Life Guaranteed Issue (Graded)",
    "GTL Graded Benefit (Graded)",
    "Transamerica FE Express Solution (Level)",
    "Transamerica Graded Express Solution (Graded)",
    "American-Amicable: Senior Choice Immediate Death Benefit Plan (Level)",
    "American-Amicable: Senior Choice Graded Death Benefit Plan (Graded)",
    "American-Amicable: Senior Choice Return of Premium Benefit Plan (ROP)",
    "Mutual of Omaha: Living Promise Level Benefit Plan (Level)",
    "Mutual of Omaha: Living Promise Graded Benefit Plan (Graded)",
  ];
  const labels = (cs: Awaited<ReturnType<typeof listCarriers>>) =>
    cs
      .flatMap((c) => c.plans)
      .sort((a, b) => a.sort - b.sort)
      .map((x) => x.label);

  it("every workspace gets the ten legacy carriers once, in order, with their exact labels", async () => {
    expect(STANDARD_CARRIERS.flatMap((c) => c.products.map(([label]) => label))).toEqual(LEGACY);
    const env = await setup();
    const all = labels(await listCarriers(env.closer.crm));
    expect(all.slice(0, 10)).toEqual(LEGACY);
    expect(all).toContain("Mutual Example — Final Expense Level"); // the workspace's own products follow
    // Added once: switching a product off sticks, and nothing is added again.
    const cica = (await listCarriers(env.superAdmin)).find((c) => c.name === "Citizens/CICA Life")!;
    await savePlan(env.superAdmin, { name: cica.plans[1]!.name, active: false }, cica.plans[1]!.id);
    const after = labels(await listCarriers(env.closer.crm));
    expect(after).not.toContain(LEGACY[1]);
    expect(after).toHaveLength(all.length - 1);
    expect(await prisma.crmPlan.count({ where: { carrier: { workspaceId: env.ws.id } } })).toBe(11);
  });

  it("labels name the carrier once", () => {
    expect(productLabel("GTL", "GTL Graded Benefit (Graded)")).toBe("GTL Graded Benefit (Graded)");
    expect(productLabel("Mutual Example", "Final Expense Level")).toBe("Mutual Example — Final Expense Level");
  });

  it("the backup carrier is optional, recorded only, never the primary, and shows in detail and export", async () => {
    const env = await setup();
    const products = (await listCarriers(env.superAdmin)).flatMap((c) => c.plans);
    const primary = products.find((x) => x.label === LEGACY[3])!;
    const backup = products.find((x) => x.label === LEGACY[8])!;

    // No backup: submits fine and shows nothing for it.
    const a = await submitted(env);
    expect((await getLead(env.admin.crm, a)).backupCarrier).toBeNull();

    // Primary sets the carrier (whatever carrierId the client sent); backup is stored as given.
    const { id } = await createLead(env.closer.crm);
    const form = fullForm(env);
    form.plan = { ...form.plan, carrierId: env.carrier.id, planId: primary.id, backupPlanId: backup.id } as typeof form.plan;
    const saved = await saveLead(env.closer.crm, id, { version: 1, form, secrets: { ...SECRETS, ssn: nextSsn() } });
    const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(row.planId).toBe(primary.id);
    expect(row.backupPlanId).toBe(backup.id);
    expect(row.carrierId).not.toBe(env.carrier.id);
    const draft = await getLead(env.closer.crm, id);
    expect(draft.carrier).toBe(LEGACY[3]);
    expect(draft.backupCarrier).toBe(LEGACY[8]);
    expect(draft.form?.plan.backupPlanId).toBe(backup.id);

    // The backup adds no required fields; choosing the primary as backup is refused at submit.
    const base = { ...draft.form!, plan: { ...draft.form!.plan, backupPlanId: "" } };
    const without = missingForSubmit(base, { ...SECRETS, beneficiaryDobs: ["01/02/1980"], answers: {} }, true);
    const withBackup = missingForSubmit(
      { ...base, plan: { ...base.plan, backupPlanId: backup.id } },
      { ...SECRETS, beneficiaryDobs: ["01/02/1980"], answers: {} },
      true,
    );
    expect(withBackup).toEqual(without);
    expect(
      missingForSubmit(
        { ...base, plan: { ...base.plan, backupPlanId: primary.id } },
        { ...SECRETS, beneficiaryDobs: ["01/02/1980"], answers: {} },
        true,
      ).map((m) => m.field),
    ).toContain("plan.backupPlanId");

    // A product from another workspace is dropped.
    const other = await makeWorkspace();
    const foreign = await prisma.crmCarrier.create({
      data: { workspaceId: other.ws.id, name: "Elsewhere", plans: { create: { name: "Other plan" } } },
      include: { plans: true },
    });
    form.plan = { ...form.plan, backupPlanId: foreign.plans[0]!.id } as typeof form.plan;
    await saveLead(env.closer.crm, id, { version: saved.version, form });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id } })).backupPlanId).toBeNull();
    form.plan = { ...form.plan, backupPlanId: backup.id } as typeof form.plan;
    const again = await saveLead(env.closer.crm, id, { version: saved.version + 1, form });
    ({ version: again.version } = await uploadDnc(env.closer.crm, id, Readable.from(PNG)));
    await submitLead(env.closer.crm, id, { version: again.version, writerId: env.intake.user.id });

    // The closer's summary after submit hides both; admins see both in the list, CSV and PDF.
    const mine = await getLead(env.closer.crm, id);
    expect(mine.carrier).toBeNull();
    expect(mine.backupCarrier).toBeNull();
    const listed = (await listLeads(env.admin.crm, {})).leads.find((l) => l.id === id)!;
    expect([listed.carrier, listed.backupCarrier]).toEqual([LEGACY[3], LEGACY[8]]);
    expect((await listLeads(env.admin.crm, { q: "Living Promise" })).leads.map((l) => l.id)).toEqual([id]);
    const { csv } = await exportLeadsCsv(env.admin.crm, { ids: [a, id] });
    const rows = csv.trim().split("\n");
    expect(rows.find((r) => r.includes("Lead ID"))).toContain('"Primary carrier","Backup carrier"');
    expect(rows.find((r) => r.includes(id))).toContain(`"${LEGACY[3]}","${LEGACY[8]}"`);
    expect(rows.find((r) => r.includes(a))).toContain('"Mutual Example — Final Expense Level",""');
    const pdf = (await exportLeadPdf(env.admin.crm, id)).pdf.toString("latin1");
    expect(pdf).toContain("Backup carrier");
  });
});

describe("CRM carrier questions and carrier list management", () => {
  async function withQuestions(env: Env) {
    const q1 = await saveQuestion(
      env.admin.crm,
      { label: "Hospitalized in the past 2 years?", kind: "YES_NO", required: true },
      { planId: env.plan.id },
    );
    const q2 = await saveQuestion(
      env.admin.crm,
      { label: "Tobacco type", kind: "CHOICE", options: ["Cigarettes", "Cigars", "Cigarettes"], required: false },
      { planId: env.plan.id },
    );
    return { q1, q2 };
  }

  it("admins add, edit, reorder, copy and remove questions; everyone in the CRM can read them", async () => {
    const env = await setup();
    const { q1, q2 } = await withQuestions(env);
    expect(q2.options).toEqual(["Cigarettes", "Cigars"]); // duplicates dropped
    await expect(
      saveQuestion(env.admin.crm, { label: "Pick", kind: "CHOICE", options: ["Only one"] }, { planId: env.plan.id }),
    ).rejects.toThrow(/two options/);
    await expect(saveQuestion(env.closer.crm, { label: "X", kind: "TEXT" }, { planId: env.plan.id })).rejects.toThrow(
      /permission/,
    );
    await expect(deleteQuestion(env.writer.crm, q1.id)).rejects.toThrow(/permission/);
    expect((await listQuestions(env.closer.crm, env.plan.id)).map((q) => q.label)).toEqual([q1.label, q2.label]);

    await moveQuestion(env.admin.crm, q2.id, "up");
    expect((await listQuestions(env.admin.crm, env.plan.id)).map((q) => q.id)).toEqual([q2.id, q1.id]);
    await saveQuestion(env.admin.crm, { label: "Hospitalized in the past 5 years?", kind: "YES_NO" }, { id: q1.id });
    expect((await listQuestions(env.admin.crm, env.plan.id))[1]!.label).toBe("Hospitalized in the past 5 years?");

    const other = (await listCarriers(env.superAdmin)).flatMap((c) => c.plans).find((p) => p.id !== env.plan.id)!;
    expect(await copyQuestions(env.admin.crm, { fromPlanId: env.plan.id, toPlanId: other.id })).toEqual({ copied: 2 });
    expect(await listQuestions(env.admin.crm, other.id)).toHaveLength(2);
    expect((await listCarriers(env.superAdmin)).flatMap((c) => c.plans).find((p) => p.id === other.id)!.questionCount).toBe(2);

    await deleteQuestion(env.admin.crm, q2.id);
    expect((await listQuestions(env.admin.crm, env.plan.id)).map((q) => q.id)).toEqual([q1.id]);
    const audit = await prisma.auditLog.findMany({ where: { workspaceId: env.ws.id, action: { startsWith: "crm.question" } } });
    expect(audit.map((a) => a.action).sort()).toEqual(
      ["crm.question.added", "crm.question.added", "crm.question.copied", "crm.question.removed", "crm.question.updated"].sort(),
    );

    // Another workspace's admin cannot touch them.
    const otherWs = await setup();
    await expect(listQuestions(otherWs.admin.crm, env.plan.id)).rejects.toThrow(/not found/i);
    await expect(deleteQuestion(otherWs.admin.crm, q1.id)).rejects.toThrow(/not found/i);
  });

  it("the primary carrier's questions are answered, stored encrypted, required at submit and shown to reviewers", async () => {
    const env = await setup();
    const { q1, q2 } = await withQuestions(env);
    const { id } = await createLead(env.closer.crm);
    let { version } = await saveLead(env.closer.crm, id, {
      version: 1,
      form: fullForm(env),
      secrets: { ...SECRETS, ssn: nextSsn() },
      answers: { [q2.id]: "Cigars", "not-a-question": "x" },
    });
    ({ version } = await uploadDnc(env.closer.crm, id, Readable.from(PNG)));
    // q1 is required: submit refuses until it is answered, and checks the answer's type.
    await expect(submitLead(env.closer.crm, id, { version })).rejects.toThrow(/Hospitalized in the past 2 years\?/);
    ({ version } = await saveLead(env.closer.crm, id, { version, form: fullForm(env), answers: { [q1.id]: "maybe" } }));
    await expect(submitLead(env.closer.crm, id, { version })).rejects.toThrow(/Choose Yes or No/);
    ({ version } = await saveLead(env.closer.crm, id, { version, form: fullForm(env), answers: { [q1.id]: "YES" } }));

    const row = await prisma.lead.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(row.details)).not.toContain("Cigars");
    expect(row.secrets).not.toContain("Cigars");
    const edits = await prisma.leadEvent.findMany({ where: { leadId: id, kind: "edited" } });
    expect(JSON.stringify(edits)).toContain("carrierQuestions");
    expect(JSON.stringify(edits)).not.toContain("Cigars");

    const draft = await getLead(env.closer.crm, id);
    expect(draft.answers).toEqual({ [q1.id]: "YES", [q2.id]: "Cigars" });
    await submitLead(env.closer.crm, id, { version, writerId: env.intake.user.id });
    expect((await getLead(env.closer.crm, id)).packet).toBeNull(); // the closer's summary

    // The admin rewords one question and removes the other: the answer stays readable under its old text.
    await deleteQuestion(env.admin.crm, q2.id);
    const admin = await getLead(env.admin.crm, id);
    expect(admin.packet).toEqual([
      expect.objectContaining({ label: q1.label, answer: "Yes", removed: false }),
      expect.objectContaining({ label: "Tobacco type", answer: "Cigars", removed: true }),
    ]);
    const pdf = (await exportLeadPdf(env.admin.crm, id)).pdf.toString("latin1");
    expect(pdf).toContain("Carrier application questions");
    const { csv } = await exportLeadsCsv(env.admin.crm, { ids: [id] });
    expect(csv).not.toContain("Cigars"); // answers are health details: never in the CSV

    // Writers reading closed deals see the questions but not the answers.
    await assignWriter(env.admin.crm, id, { writerId: env.writer.user.id });
    await recordOutcome(env.writer.crm, id, { status: "DEAL_CLOSED" });
    const other = await getLead(env.writer2.crm, id);
    expect(other.answers).toBeNull();
    expect(other.packet?.every((q) => q.answer === null)).toBe(true);
  });

  it("carriers in use cannot be removed (switch them off instead); unused ones can; products reorder within their carrier", async () => {
    const env = await setup();
    const id = await submitted(env);
    await expect(deletePlan(env.admin.crm, env.plan.id)).rejects.toThrow(/on 1 application.*Switch it off/);
    await expect(deleteCarrier(env.admin.crm, env.carrier.id)).rejects.toThrow(/Switch it off/);
    await expect(deletePlan(env.closer.crm, env.plan.id)).rejects.toThrow(/permission/);
    expect(id).toBeTruthy();

    const gtl = (await listCarriers(env.superAdmin)).find((c) => c.name === "GTL")!;
    await saveQuestion(env.admin.crm, { label: "Q", kind: "TEXT" }, { planId: gtl.plans[0]!.id });
    await deleteCarrier(env.admin.crm, gtl.id);
    expect((await listCarriers(env.superAdmin)).find((c) => c.name === "GTL")).toBeUndefined();
    expect(await prisma.crmQuestion.count({ where: { planId: gtl.plans[0]!.id } })).toBe(0);

    const amam = (await listCarriers(env.superAdmin)).find((c) => c.name === "American-Amicable")!;
    const before = amam.plans.map((p) => p.id);
    await movePlan(env.admin.crm, before[2]!, "up");
    const after = (await listCarriers(env.superAdmin)).find((c) => c.name === "American-Amicable")!;
    expect(after.plans.map((p) => p.id)).toEqual([before[0], before[2], before[1]]);
    // Its place among the other carriers is unchanged.
    const order = (await listCarriers(env.superAdmin)).map((c) => c.name);
    expect(order.indexOf("American-Amicable")).toBe(order.indexOf("Transamerica") + 1);

    await deletePlan(env.admin.crm, before[0]!);
    const audit = await prisma.auditLog.findMany({
      where: { workspaceId: env.ws.id, action: { in: ["crm.product.removed", "crm.carrier.removed"] } },
    });
    expect(audit).toHaveLength(2);
  });
});

describe("CRM realtime, notifications and chat", () => {
  it("lead events go only to people who may see the lead, with no client details", async () => {
    const env = await setup();
    const id = await submitted(env);
    await assignWriter(env.leader.crm, id, { writerId: env.writer.user.id });
    const audience = await leadAudience(env.ws.id, {
      closerId: env.closer.user.id,
      writerId: env.writer.user.id,
      teamId: env.teamA.id,
    });
    expect(audience).toEqual(
      expect.arrayContaining([env.closer.user.id, env.writer.user.id, env.leader.user.id, env.admin.user.id, env.owner.id]),
    );
    for (const outsider of [env.closer2, env.closerB, env.writer2, env.leaderB]) expect(audience).not.toContain(outsider.user.id);
    await new Promise((r) => setTimeout(r, 50));
    const crmEvents = recorder.events.filter((e) => e.event === "crm:lead");
    expect(crmEvents.length).toBeGreaterThan(0);
    for (const e of crmEvents) {
      expect(e.payload).toEqual({ leadId: id });
      expect([
        `user:${env.closer2.user.id}`,
        `user:${env.closerB.user.id}`,
        `user:${env.writer2.user.id}`,
        `user:${env.leaderB.user.id}`,
      ]).not.toContain(e.target);
    }
    const notes = recorder.events.filter((e) => e.event === "notification");
    expect(notes).toContainEqual(expect.objectContaining({ target: `user:${env.writer.user.id}` }));
    expect(JSON.stringify(notes)).not.toMatch(/Jane|6789|Austin|1950/);
  });

  it("posts cards with only Lead ID, closer, carrier and premium in the CRM channel", async () => {
    const env = await setup();
    const channel = await prisma.conversation.create({
      data: { workspaceId: env.ws.id, kind: "CHANNEL", visibility: "PRIVATE", name: "crm-deals", createdById: env.owner.id },
    });
    await expect(updateCrmSettings(env.admin.crm, { channelId: channel.id })).resolves.toMatchObject({ channelId: channel.id });
    const id = await submitted(env);
    await assignWriter(env.leader.crm, id, { writerId: env.writer.user.id });
    await recordOutcome(env.writer.crm, id, { status: "DEAL_CLOSED" });
    const msgs = await prisma.message.findMany({ where: { conversationId: channel.id }, orderBy: { seq: "asc" } });
    expect(msgs.map((m) => m.body)).toEqual([
      `New application: ${id} · Closer: ${env.closer.user.name} · Mutual Example — Final Expense Level · $45.50/mo`,
      `🎉 Deal closed: ${id} · Closer: ${env.closer.user.name} · Mutual Example — Final Expense Level · $45.50/mo`,
    ]);
    expect(JSON.stringify(msgs)).not.toMatch(/Jane|6789|Austin|1950|Hypertension/);
  });

  it("every writer sees all closed deals read-only, with sensitive details kept hidden", async () => {
    const env = await setup();
    const closed = await submitted(env);
    const open = await submitted(env);
    await assignWriter(env.admin.crm, closed, { writerId: env.writer.user.id });
    await assignWriter(env.admin.crm, open, { writerId: env.writer.user.id });
    await expect(getLead(env.writer2.crm, closed)).rejects.toThrow(/not found/i);
    await recordOutcome(env.writer.crm, closed, { status: "DEAL_CLOSED" });

    // writer2 never worked on it but can open it from Closed Deals.
    expect((await listLeads(env.writer2.crm, { view: "closed" })).leads.map((l) => l.id)).toEqual([closed]);
    const d = await getLead(env.writer2.crm, closed);
    expect(d.rights).toMatchObject({
      view: "full",
      reveal: false,
      edit: false,
      outcome: false,
      download: false,
      assign: false,
      reopen: false,
    });
    expect(d.masks).toMatchObject({ ssn: "•••• 6789" });
    expect(JSON.stringify(d)).not.toMatch(/123456789|011000015|Hypertension/);
    await expect(revealSecret(env.writer2.crm, closed, "ssn")).rejects.toThrow(/permission/);
    await expect(dncLink(env.writer2.crm, closed)).rejects.toThrow(/Not found/);
    await expect(exportLeadPdf(env.writer2.crm, closed)).rejects.toThrow(/permission/);
    await expect(exportLeadsCsv(env.writer2.crm, { ids: [closed] })).rejects.toThrow(/cannot download/);
    await expect(recordOutcome(env.writer2.crm, closed, { status: "VERIFIED" })).rejects.toThrow(/cannot/);
    await expect(saveLead(env.writer2.crm, closed, { version: d.version, form: fullForm(env) })).rejects.toThrow();
    await addComment(env.writer2.crm, closed, { body: "Nice close" });

    // Leads that are not closed stay private to their writer.
    await expect(getLead(env.writer2.crm, open)).rejects.toThrow(/not found/i);
    expect((await listLeads(env.writer2.crm, {})).leads.map((l) => l.id)).toEqual([]);
    // The overview still counts only their own work.
    expect((await crmOverview(env.writer2.crm)).cards.all).toBe(0);
    expect((await crmOverview(env.writer.crm)).cards.all).toBe(2);
    // Closing a deal tells every writer; reopening takes it away again.
    const audience = await leadAudience(env.ws.id, {
      closerId: env.closer.user.id,
      writerId: env.writer.user.id,
      teamId: env.teamA.id,
      status: "DEAL_CLOSED",
    });
    expect(audience).toContain(env.writer2.user.id);
    await reopenLead(env.admin.crm, closed, { reason: "Chargeback" });
    await expect(getLead(env.writer2.crm, closed)).rejects.toThrow(/not found/i);
  });

  it("comments are threaded per lead for people who can see it", async () => {
    const env = await setup();
    const id = await submitted(env);
    await addComment(env.leader.crm, id, { body: "Please verify the bank" });
    await expect(addComment(env.closer.crm, id, { body: "hi" })).rejects.toThrow(/permission/);
    expect((await getLead(env.admin.crm, id)).comments.map((c) => c.body)).toEqual(["Please verify the bank"]);
  });
});

describe("CRM leaderboard", () => {
  it("ranks closers by deals closed, credits once, and reverses on reopen", async () => {
    const env = await setup();
    const a = await submitted(env);
    const b = await submitted(env);
    const c = await submitted(env, env.closer2.crm);
    for (const id of [a, b, c]) await assignWriter(env.admin.crm, id, { writerId: env.writer.user.id });
    await recordOutcome(env.writer.crm, a, { status: "DEAL_CLOSED" });
    await recordOutcome(env.writer.crm, b, { status: "DEAL_CLOSED" });
    await recordOutcome(env.writer.crm, c, { status: "VERIFIED" });
    let board = await crmLeaderboard(env.closer.crm, { period: "today" });
    expect(board.closers[0]).toMatchObject({
      userId: env.closer.user.id,
      closed: 2,
      premiumCents: 9100,
      submitted: 2,
      conversion: 100,
      rank: 1,
    });
    expect(board.closers.find((r) => r.userId === env.closer2.user.id)).toMatchObject({
      closed: 0,
      verified: 1,
      submitted: 1,
      conversion: 0,
    });
    expect(board.writers[0]).toMatchObject({ userId: env.writer.user.id, closed: 2, handled: 3 });
    expect(board.totals).toMatchObject({ closed: 2, premiumCents: 9100 });
    expect(JSON.stringify(board)).not.toMatch(/Jane|FE-/);

    await reopenLead(env.admin.crm, a, { reason: "Chargeback" });
    board = await crmLeaderboard(env.admin.crm, { period: "week" });
    expect(board.closers[0]).toMatchObject({ closed: 1 });
    // Closing again credits the original day once.
    await recordOutcome(env.writer.crm, a, { status: "DEAL_CLOSED" });
    board = await crmLeaderboard(env.admin.crm, { period: "month", teamId: env.teamA.id });
    expect(board.closers[0]).toMatchObject({ closed: 2 });
    board = await crmLeaderboard(env.admin.crm, { period: "today", teamId: env.teamB.id });
    expect(board.totals.closed).toBe(0);
  });
});

describe("partner agencies", () => {
  async function agencyEnv() {
    const env = await setup();
    const tag = Math.random().toString(36).slice(2, 8);
    const domain = `tp${tag}.test`;
    const agency = await saveAgency(env.ownerActor, null, {
      name: `TruePromise&Legacy ${tag}`,
      slug: `tpl-${tag}`,
      color: "#7C3AED",
      tagline: "Final expense writers",
      emailDomains: [`@${domain.toUpperCase()}`],
    });
    async function agencyPerson(manager = false, crm = true) {
      const user = await makeUser(manager ? "Agency Manager" : "Agency Writer", domain);
      const inv = await inviteAgencyMember(env.ownerActor, agency.id, { email: user.email, manager });
      expect(inv.token).toBeTruthy();
      await acceptPendingInvites(user.id, user.email);
      const actor = await loadActor(user.id, env.ws.slug);
      if (!crm) return { user, actor, crm: null as unknown as CrmActor };
      const { code } = await grantCrmAccess(env.superAdmin, { userId: user.id, role: "WRITER" });
      await activateCrm(actor, `s-${user.id}`, { code, pin: "582047" });
      return { user, actor, crm: await requireCrm(actor, `s-${user.id}`) };
    }
    const manager = await agencyPerson(true);
    const aw1 = await agencyPerson();
    const aw2 = await agencyPerson();
    return { ...env, agency, domain, agencyPerson, manager, aw1, aw2 };
  }

  it("is set up by Owners and Admins only, with its own email domain and sign-in link", async () => {
    const env = await agencyEnv();
    expect(env.agency).toMatchObject({ color: "#7c3aed", emailDomains: [env.domain], active: true });
    expect((await listAgencies(env.ownerActor)).find((a) => a.id === env.agency.id)).toMatchObject({ members: 3 });
    await expect(
      saveAgency(env.closer.actor, null, { name: "X", slug: "x-agency", color: "#000000", emailDomains: ["x.test"] }),
    ).rejects.toThrow();
    await expect(
      saveAgency(env.ownerActor, null, {
        name: "Own domain",
        slug: `own-${env.domain.slice(2, 8)}`,
        color: "#000000",
        emailDomains: ["acme.test"],
      }),
    ).rejects.toThrow(/company's own domain/);
    await expect(
      saveAgency(env.ownerActor, null, {
        name: "Clash",
        slug: `clash-${env.domain.slice(2, 8)}`,
        color: "#000000",
        emailDomains: [env.domain],
      }),
    ).rejects.toThrow(/already uses/);
    expect(await agencyBySlug(env.agency.slug)).toMatchObject({ name: env.agency.name, tagline: "Final expense writers" });
    await expect(listAgencies(env.admin.actor)).rejects.toThrow(); // a CRM admin is not a workspace admin
    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: env.ws.id, action: "agency.created" } });
    expect(audit?.targetId).toBe(env.agency.id);
  });

  it("agency addresses sign in only through the agency, always as Guests tagged with it", async () => {
    const env = await agencyEnv();
    expect(await isAllowedEmail(`someone@${env.domain}`)).toBe(true);
    expect(await isAllowedEmail("someone@gmail.com")).toBe(false);
    // Not through the company's own invites, and only the agency's domain through the agency's.
    await expect(createInvite(env.ownerActor, { email: `x@${env.domain}`, role: "AGENT" })).rejects.toThrow(/company email/);
    await expect(inviteAgencyMember(env.ownerActor, env.agency.id, { email: "x@acme.test" })).rejects.toThrow(/can join/);
    await expect(inviteAgencyMember(env.closer.actor, env.agency.id, { email: `x@${env.domain}` })).rejects.toThrow();
    const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: env.aw1.user.id } });
    expect(m).toMatchObject({ role: "GUEST", agencyId: env.agency.id, agencyManager: false });
    expect(env.manager.actor).toMatchObject({ agencyId: env.agency.id, agencyManager: true });
    // They stay Guests and stay Writing Agents.
    await expect(changeMemberRole(env.ownerActor, env.aw1.user.id, "AGENT")).rejects.toThrow(/keep the Guest role/);
    const fresh = await env.agencyPerson(false, false);
    await expect(grantCrmAccess(env.superAdmin, { userId: fresh.user.id, role: "CLOSER" })).rejects.toThrow(
      /only be Writing Agents/,
    );
    // They see only their own agency's people.
    const seen = (await listMembers(env.aw1.actor)).map((x) => x.userId);
    expect(seen).toContain(env.manager.user.id);
    expect(seen).not.toContain(env.closer.user.id);
    expect((await agencyPeople(env.ownerActor, env.agency.id)).members.find((x) => x.userId === env.aw1.user.id)).toMatchObject({
      crm: "ACTIVE",
      crmRole: "WRITER",
    });
    // An agency invite carries the agency.
    const u = await makeUser("Later", env.domain);
    const inv = await inviteAgencyMember(env.ownerActor, env.agency.id, { email: u.email });
    expect((await findUsableInvite(inv.token))?.agency?.slug).toBe(env.agency.slug);
  });

  it("leads go to the agency's queue or a writer; each writer sees only their own, the manager all of the agency's", async () => {
    const env = await agencyEnv();
    const toPool = await submitted(env);
    const direct = await submitted(env);
    const inHouse = await submitted(env);
    recorder.events.length = 0;
    await assignWriter(env.leader.crm, toPool, { agencyId: env.agency.id });
    await assignWriter(env.leader.crm, direct, { writerId: env.aw1.user.id });
    await assignWriter(env.leader.crm, inHouse, { writerId: env.writer.user.id });
    await new Promise((r) => setTimeout(r, 30));
    const notes = recorder.events.filter((e) => e.event === "notification");
    expect(notes).toContainEqual(
      expect.objectContaining({
        target: `user:${env.manager.user.id}`,
        payload: expect.objectContaining({ title: `New lead for ${env.agency.name}` }),
      }),
    );
    expect(notes).toContainEqual(expect.objectContaining({ target: `user:${env.aw1.user.id}` }));
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: direct } })).agencyId).toBe(env.agency.id);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: inHouse } })).agencyId).toBeNull();

    const ids = async (a: CrmActor, view = "all") => (await listLeads(a, { view })).leads.map((l) => l.id);
    expect(await ids(env.manager.crm)).toEqual(expect.arrayContaining([toPool, direct]));
    expect(await ids(env.manager.crm)).not.toContain(inHouse);
    expect(await ids(env.manager.crm, "pool")).toEqual([toPool]);
    expect(await ids(env.aw1.crm)).toEqual([direct]);
    expect(await ids(env.aw2.crm)).toEqual([]);
    await expect(getLead(env.aw2.crm, direct)).rejects.toThrow();
    await expect(getLead(env.aw1.crm, inHouse)).rejects.toThrow();
    expect((await getLead(env.aw1.crm, direct)).agency).toMatchObject({ id: env.agency.id });

    // The manager shares out the queue, only to the agency's writers.
    await expect(assignWriter(env.manager.crm, toPool, { writerId: env.writer.user.id })).rejects.toThrow(/your agency/);
    await expect(assignWriter(env.manager.crm, inHouse, { writerId: env.aw2.user.id })).rejects.toThrow();
    await assignWriter(env.manager.crm, toPool, { writerId: env.aw2.user.id });
    expect(await ids(env.aw2.crm)).toEqual([toPool]);
    expect(await ids(env.manager.crm, "pool")).toEqual([]);
    // Writers cannot reassign.
    await expect(assignWriter(env.aw2.crm, toPool, { writerId: env.aw1.user.id })).rejects.toThrow();
    // A writer of another agency is refused for this agency.
    await expect(
      assignWriter(env.leader.crm, inHouse, { agencyId: env.agency.id, writerId: env.writer.user.id }),
    ).rejects.toThrow(/not with that agency/);
    // The company's board is not in the portal.
    await expect(crmLeaderboard(env.aw1.crm, {})).rejects.toThrow();
  });

  it("the agency's work is reported back to the closer and the team leaders; comments cross both ways", async () => {
    const env = await agencyEnv();
    const id = await submitted(env);
    await assignWriter(env.leader.crm, id, { writerId: env.aw1.user.id });
    recorder.events.length = 0;
    const { version } = await getLead(env.aw1.crm, id);
    await recordOutcome(env.aw1.crm, id, {
      status: "CALL_AGAIN",
      at: new Date(Date.now() + 3_600_000).toISOString(),
      note: "Client asked for a call after lunch",
      version,
    });
    await addComment(env.aw1.crm, id, { body: "Left a voicemail" });
    await new Promise((r) => setTimeout(r, 30));
    const to = (u: string) =>
      recorder.events
        .filter((e) => e.event === "notification" && e.target === `user:${u}`)
        .map((e) => (e.payload as { title: string }).title);
    for (const u of [env.closer.user.id, env.leader.user.id]) {
      expect(to(u)).toContain(`${env.agency.name}: Call again`);
      expect(to(u)).toContain(`${env.agency.name} commented`);
    }
    expect(to(env.leaderB.user.id)).toEqual([]);
    recorder.events.length = 0;
    await addComment(env.leader.crm, id, { body: "Thanks, the client prefers mornings" });
    await new Promise((r) => setTimeout(r, 30));
    expect(to(env.aw1.user.id).some((t) => t.startsWith("New comment from"))).toBe(true);
    expect(JSON.stringify(recorder.events)).not.toMatch(/Jane|6789|Austin|1950/);
  });

  it("switching the agency off, or one person off, closes their access", async () => {
    const env = await agencyEnv();
    await prisma.session.create({
      data: {
        id: `s-${env.aw1.user.id}`,
        token: `t-${env.aw1.user.id}`,
        userId: env.aw1.user.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await updateAgencyMember(env.ownerActor, env.agency.id, env.aw2.user.id, { active: false });
    await expect(loadActor(env.aw2.user.id, env.ws.slug)).rejects.toThrow();
    await updateAgencyMember(env.ownerActor, env.agency.id, env.aw1.user.id, { manager: true });
    expect((await loadActor(env.aw1.user.id, env.ws.slug)).agencyManager).toBe(true);
    await saveAgency(env.ownerActor, env.agency.id, { ...env.agency, active: false });
    await expect(loadActor(env.aw1.user.id, env.ws.slug)).rejects.toThrow();
    expect(await prisma.session.count({ where: { userId: env.aw1.user.id } })).toBe(0);
    expect(await isAllowedEmail(env.aw1.user.email)).toBe(false);
    expect(await agencyBySlug(env.agency.slug)).toBeNull();
  });
});

describe("closers choose the writing agent as they submit", () => {
  it("a closer must pick an active writing agent (the company's or a partner agency's); it lands in their queue", async () => {
    const env = await setup();
    const { id } = await createLead(env.closer.crm);
    let { version } = await saveLead(env.closer.crm, id, {
      version: 1,
      form: fullForm(env),
      secrets: { ...SECRETS, ssn: nextSsn() },
    });
    ({ version } = await uploadDnc(env.closer.crm, id, Readable.from(PNG)));
    await expect(submitLead(env.closer.crm, id, { version })).rejects.toThrow(/Choose the writing agent/);
    await expect(submitLead(env.closer.crm, id, { version, writerId: env.closer2.user.id })).rejects.toThrow(
      /active writing agent/,
    );
    recorder.events.length = 0;
    await submitLead(env.closer.crm, id, { version, writerId: env.writer.user.id });
    const lead = await getLead(env.writer.crm, id);
    expect(lead).toMatchObject({ status: "AWAITING_REVIEW", writer: { id: env.writer.user.id } });
    expect(lead.rights.outcome).toBe(true);
    expect((await listLeads(env.writer.crm, { view: "queue" })).leads.map((l) => l.id)).toContain(id);
    await new Promise((r) => setTimeout(r, 30));
    expect(recorder.events).toContainEqual(
      expect.objectContaining({
        target: `user:${env.writer.user.id}`,
        event: "notification",
        payload: expect.objectContaining({ title: "New application assigned to you" }),
      }),
    );
    const events = await prisma.leadEvent.findMany({ where: { leadId: id, kind: "submitted" } });
    expect(events[0]?.note).toMatch(/^Assigned to /);
  });

  it("every status the writing agent marks reaches the closer; the board lists submissions without client details", async () => {
    const env = await setup();
    const id = await submitted(env);
    await assignWriter(env.leader.crm, id, { writerId: env.writer.user.id });
    recorder.events.length = 0;
    await recordOutcome(env.writer.crm, id, { status: "VERIFIED", note: "Spoke to the client" });
    await new Promise((r) => setTimeout(r, 30));
    const toCloser = recorder.events.filter((e) => e.event === "notification" && e.target === `user:${env.closer.user.id}`);
    expect(toCloser).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ title: `Verified: ${id}` }) }));
    expect(JSON.stringify(toCloser)).not.toMatch(/Jane|6789|Austin|1950/);

    const board = await crmLeaderboard(env.writer2.crm, { period: "today" });
    const row = board.submissions?.find((r) => r.id === id);
    expect(row).toEqual({
      id,
      clientName: "Jane Example",
      closer: expect.any(String),
      writer: expect.any(String),
      agency: null,
      submittedAt: expect.any(String),
      status: "VERIFIED",
    });
    expect(JSON.stringify(board.submissions)).not.toMatch(/6789|Austin|1950|Test Bank/);
    // Closers see the rankings only.
    expect((await crmLeaderboard(env.closer2.crm, { period: "today" })).submissions).toBeNull();
  });
});
