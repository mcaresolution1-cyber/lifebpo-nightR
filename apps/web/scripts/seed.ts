/**
 * Development seed with fake data only. Refuses to run when NODE_ENV=production.
 * Creates workspace "demo" with teams and people on the first ALLOWED_EMAIL_DOMAINS domain.
 * Every seeded account uses the password printed at the end.
 */
import "./load-env";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { faker } from "@faker-js/faker";
import {
  acceptPendingInvites,
  inviteAgencyMember,
  saveAgency,
  createChannel,
  createNote,
  createPoll,
  createTodo,
  getAllowedDomains,
  loadActorById,
  localDay,
  saveShift,
  setRoster,
  saveScores,
  setTarget,
  periodStart,
  addDays,
  ROLES,
  sendMessage,
  addStarterWorkflows,
  listWorkflowTemplates,
  submitWorkflowRequest,
  activateCrm,
  assignWriter,
  bootstrapCrmSuperAdmin,
  createLead,
  crmConfigured,
  grantCrmAccess,
  listCarriers,
  recordOutcome,
  returnToCloser,
  addComment,
  requireCrm,
  saveLead,
  submitLead,
  updateCrmSettings,
  uploadDnc,
  type CrmActor,
} from "@teamhub/core";
import { prisma, type Role } from "@teamhub/db";
import { hashPassword } from "better-auth/crypto";

const PASSWORD = "Demo-Password-123";
const CRM_PIN = "582047";
// A 1x1 PNG standing in for the DNC screenshot on fake applications.
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);
const SLUG = "demo";
/** Fake domain for the demo partner agency (never a real company's). */
const AGENCY_DOMAIN = "truepromise.test";

async function createUser(name: string, email: string, passwordHash: string) {
  const id = randomUUID();
  await prisma.user.create({ data: { id, name, email, emailVerified: true } });
  await prisma.account.create({
    data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: passwordHash },
  });
  return id;
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed a production database.");
  faker.seed(42);
  const domain = getAllowedDomains()[0] as string;
  if (await prisma.workspace.findUnique({ where: { slug: SLUG } })) {
    console.log(`Workspace "${SLUG}" already exists; nothing to do.`);
    return;
  }
  const passwordHash = await hashPassword(PASSWORD);

  const ws = await prisma.workspace.create({ data: { name: "Demo Contact Center", slug: SLUG } });
  const teams = await Promise.all(
    [
      ["DEPARTMENT", "Sales"],
      ["DEPARTMENT", "Quality"],
      ["DEPARTMENT", "IT"],
      ["LOCATION", "Head Office"],
      ["LOCATION", "Work from home"],
      ["CAMPAIGN", "Medicare Night"],
      ["CAMPAIGN", "Solar Day"],
    ].map(([kind, name]) =>
      prisma.team.create({ data: { workspaceId: ws.id, kind: kind as "DEPARTMENT", name: name as string } }),
    ),
  );

  const plan: { role: Role; count: number; tags: string[] }[] = [
    { role: "OWNER", count: 1, tags: [] },
    { role: "ADMIN", count: 2, tags: [] },
    { role: "HR", count: 1, tags: [] },
    { role: "HOD", count: 2, tags: [] },
    { role: "MANAGER", count: 3, tags: [] },
    { role: "TEAM_LEAD", count: 4, tags: [] },
    { role: "AGENT", count: 24, tags: ["Closer", "Verifier", "Writing Agent", "QA"] },
    { role: "GUEST", count: 1, tags: [] },
  ];

  const accounts: { email: string; role: Role; userId: string }[] = [];
  for (const { role, count, tags } of plan) {
    for (let i = 0; i < count; i++) {
      const first = faker.person.firstName();
      const last = faker.person.lastName();
      const email = `${role.toLowerCase().replace("_", "")}${i + 1}@${domain}`;
      const userId = await createUser(`${first} ${last}`, email, passwordHash);
      await prisma.workspaceMember.create({
        data: {
          workspaceId: ws.id,
          userId,
          role,
          jobTags: tags.length ? [faker.helpers.arrayElement(tags)] : [],
          extension: String(faker.number.int({ min: 1000, max: 1999 })),
          location: faker.datatype.boolean() ? "OFFICE" : "WFH",
          joinedOn: faker.date.past({ years: 3 }),
        },
      });
      const memberTeams = faker.helpers.arrayElements(teams, { min: 1, max: 3 });
      await prisma.teamMember.createMany({
        data: memberTeams.map((t) => ({ teamId: t.id, userId, isLead: role === "TEAM_LEAD" || role === "MANAGER" })),
        skipDuplicates: true,
      });
      accounts.push({ email, role, userId });
    }
  }

  // Channels with a little fake history, created through the same services the app uses.
  const owner = accounts.find((a) => a.role === "OWNER")!;
  const staff = accounts.filter((a) => a.role !== "GUEST");
  const ownerActor = await loadActorById(owner.userId, ws.id);
  const general = await createChannel(ownerActor, {
    name: "general",
    purpose: "Company-wide chat",
    memberIds: staff.map((a) => a.userId),
  });
  await createChannel(ownerActor, {
    name: "announcements",
    purpose: "Official updates from management",
    isAnnouncement: true,
    memberIds: staff.map((a) => a.userId),
  });
  await createChannel(ownerActor, { name: "medicare-night-shift", category: "PROJECT", purpose: "Night campaign floor chat" });
  for (const a of faker.helpers.arrayElements(staff, 8)) {
    const actor = await loadActorById(a.userId, ws.id);
    await sendMessage(actor, { conversationId: general.id, clientMsgId: randomUUID(), body: faker.lorem.sentence() });
  }

  // A poll, shared to-dos and a note in #general (fake content).
  await createPoll(ownerActor, general.id, {
    clientMsgId: randomUUID(),
    question: "Which day suits the team training?",
    options: ["Tuesday", "Wednesday", "Thursday"],
  });
  for (const [title, priority] of [
    ["Update the shift roster for next week", "HIGH"],
    ["Share the new call script with the floor", "MEDIUM"],
    ["Order headsets for new joiners", "LOW"],
  ] as const) {
    const assignee = faker.helpers.arrayElement(staff);
    await createTodo(ownerActor, { conversationId: general.id, title, priority, assigneeId: assignee.userId });
  }
  await createNote(ownerActor, general.id, { title: "Team handbook" });

  // Operations: shifts with this week's roster, targets, and two weeks of fake sales and transfers.
  const morning = await saveShift(ownerActor, null, { name: "Morning", startMinute: 9 * 60, endMinute: 18 * 60 });
  const night = await saveShift(ownerActor, null, { name: "Night", startMinute: 20 * 60, endMinute: 5 * 60, breakMinutes: 45 });
  const [nightTeam, solarTeam] = [teams[5]!, teams[6]!];
  const teamOf = async (teamId: string) =>
    (await prisma.teamMember.findMany({ where: { teamId }, select: { userId: true } })).map((m) => m.userId);
  const nightPeople = new Set(await teamOf(nightTeam.id));
  const floor = accounts.filter((a) => a.role === "AGENT" || a.role === "TEAM_LEAD");
  const monday = periodStart("WEEK", localDay("Asia/Karachi"));
  for (const [shift, people] of [
    [night, floor.filter((a) => nightPeople.has(a.userId))],
    [morning, floor.filter((a) => !nightPeople.has(a.userId))],
  ] as const) {
    if (people.length)
      await setRoster(ownerActor, {
        userIds: people.map((a) => a.userId),
        shiftId: shift.id,
        from: monday,
        to: addDays(monday, 4),
      });
  }

  await setTarget(ownerActor, { teamId: solarTeam.id, metric: "SALES", period: "DAY", value: 5, perPerson: 1 });
  await setTarget(ownerActor, { teamId: solarTeam.id, metric: "TRANSFERS", period: "WEEK", value: 40 });
  // Workflows: the starter request forms, with a couple of requests in flight.
  await addStarterWorkflows(ownerActor);
  const forms = new Map((await listWorkflowTemplates(ownerActor)).map((t) => [t.name, t.id]));
  const agents = accounts.filter((a) => a.role === "AGENT");
  if (agents[0]) {
    const agent = await loadActorById(agents[0].userId, ws.id);
    await submitWorkflowRequest(agent, forms.get("IT support")!, {
      category: "Headset",
      details: "The left ear cup crackles and customers say they hear an echo.",
      station: "B-14",
      urgent: true,
    });
  }
  if (agents[1]) {
    const agent = await loadActorById(agents[1].userId, ws.id);
    const day = addDays(localDay("Asia/Karachi"), 7);
    await submitWorkflowRequest(agent, forms.get("Leave request")!, {
      leave_type: "Annual",
      from: day,
      to: addDays(day, 1),
      reason: "Family wedding.",
    }).catch(() => undefined); // Skipped when the agent has no team lead to approve the first step.
  }

  const today = localDay("Asia/Karachi");
  for (const team of [solarTeam, nightTeam]) {
    const people = await teamOf(team.id);
    if (!people.length) continue;
    for (let d = 13; d >= 0; d--) {
      for (const metric of ["SALES", "TRANSFERS"] as const) {
        const most = metric === "SALES" ? 3 : 9;
        await saveScores(ownerActor, {
          teamId: team.id,
          metric,
          day: addDays(today, -d),
          entries: people.map((userId) => ({ userId, value: faker.number.int({ min: 0, max: most }) })),
        });
      }
    }
  }

  const crmLines = await seedCrm(ws.id, accounts, nightTeam.id, passwordHash);

  // The Tech Administration (not a member of any workspace): /tech. Only if the server has none yet.
  const techEmail = `tech@${domain}`;
  if (!(await prisma.user.count({ where: { isTechAdmin: true } }))) {
    const techId = await createUser("Tech Administration", techEmail, passwordHash);
    await prisma.user.update({ where: { id: techId }, data: { isTechAdmin: true } });
  }

  console.log(`\nSeeded workspace "${ws.name}" at /w/${SLUG} with ${accounts.length} people.`);
  for (const role of ROLES) {
    const first = accounts.find((a) => a.role === role);
    if (first) console.log(`  ${role.padEnd(10)} ${first.email}`);
  }
  console.log(`  ${"TECH ADMIN".padEnd(10)} ${techEmail} (/tech)`);
  console.log(`\nPassword for every seeded account: ${PASSWORD}`);
  for (const line of crmLines) console.log(line);
  console.log("");
}

/**
 * Closer CRM with fake people and fake applications. Every CRM member is activated with the
 * demo PIN, so a browser session only asks for that PIN. Skipped without CRM_ENCRYPTION_KEY.
 */
async function seedCrm(
  workspaceId: string,
  accounts: { email: string; role: Role; userId: string }[],
  teamId: string,
  passwordHash: string,
): Promise<string[]> {
  if (!crmConfigured()) return ["\nCloser CRM not seeded: set CRM_ENCRYPTION_KEY and seed again."];
  const owner = accounts.find((a) => a.role === "OWNER")!;
  const ownerActor = await loadActorById(owner.userId, workspaceId);
  const { code } = await bootstrapCrmSuperAdmin(ownerActor);
  await activateCrm(ownerActor, "seed", { code, pin: CRM_PIN });
  const superAdmin = await requireCrm(ownerActor, "seed");

  const agents = accounts.filter((a) => a.role === "AGENT");
  const crm = new Map<string, CrmActor>();
  async function grant(a: { email: string; userId: string } | undefined, role: "ADMIN" | "LEADER" | "CLOSER" | "WRITER") {
    if (!a) return;
    const actor = await loadActorById(a.userId, workspaceId);
    const { code: c } = await grantCrmAccess(superAdmin, { userId: a.userId, role, teamId });
    await activateCrm(actor, "seed", { code: c, pin: CRM_PIN });
    crm.set(a.email, await requireCrm(actor, "seed"));
  }
  await grant(
    accounts.find((a) => a.role === "ADMIN"),
    "ADMIN",
  );
  await grant(
    accounts.find((a) => a.role === "TEAM_LEAD"),
    "LEADER",
  );
  const closers = agents.slice(0, 6);
  const writers = agents.slice(6, 9);
  for (const a of closers) await grant(a, "CLOSER");
  for (const a of writers) await grant(a, "WRITER");
  // One person with a code they have not used yet, to show the pending state in Team & Access.
  if (agents[9]) await grantCrmAccess(superAdmin, { userId: agents[9].userId, role: "CLOSER", teamId });

  const channel = await createChannel(ownerActor, {
    name: "crm-sales",
    purpose: "Closer CRM: new applications and closed deals",
    visibility: "PRIVATE",
    memberIds: [...crm.keys()].map((email) => accounts.find((a) => a.email === email)!.userId),
  });
  await updateCrmSettings(superAdmin, { channelId: channel.id });

  // The standard carrier list (the legacy CRM's ten products) is added to the workspace on first use.
  const carriers = await listCarriers(superAdmin);
  const products = carriers.flatMap((c) => c.plans.map((x) => ({ ...x, carrierId: c.id })));

  let ssnSerial = 0;
  const digits = (n: number) => faker.string.numeric({ length: n, allowLeadingZeros: true });
  function form() {
    const plan = faker.helpers.arrayElement(products);
    // About a third of applications record a backup carrier (a different product; no extra fields).
    const backup = faker.helpers.maybe(() => faker.helpers.arrayElement(products.filter((x) => x.id !== plan.id)), {
      probability: 0.35,
    });
    const first = faker.person.firstName();
    const last = faker.person.lastName();
    const state = faker.location.state({ abbreviated: true });
    const draft = faker.date.soon({ days: 30 });
    const mmddyyyy = (d: Date) =>
      `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
    return {
      form: {
        customer: {
          fullName: `${first} ${last}`,
          phone: `(555) ${String(100 + ssnSerial).padStart(3, "0")}-${digits(4)}`, // unique, like the SSN
          email: faker.internet.email({ firstName: first, lastName: last, provider: "example.test" }),
          birthState: state,
          address: faker.location.streetAddress(),
          city: faker.location.city(),
          state,
          zip: faker.location.zipCode("#####"),
          height: `5'${faker.number.int({ min: 0, max: 11 })}"`,
          weight: String(faker.number.int({ min: 120, max: 240 })),
          smoker: faker.helpers.arrayElement(["YES", "NO"]),
        },
        doctor: { name: `Dr. ${faker.person.lastName()}`, phone: "", clinic: "", clinicAddress: "" },
        beneficiaries: [{ fullName: faker.person.fullName(), relationship: "Child", phone: "", address: "" }],
        plan: {
          carrierId: plan.carrierId,
          planId: plan.id,
          backupPlanId: backup?.id ?? "",
          planType: plan.planType ?? "Level",
          faceAmount: String(faker.helpers.arrayElement([5000, 10000, 15000, 20000, 25000])),
          monthlyPremium: `${faker.number.int({ min: 25, max: 140 })}.${digits(2)}`,
        },
        banking: {
          bankName: "Example Community Bank",
          accountTitle: `${first} ${last}`,
          bankAddress: "",
          accountType: faker.helpers.arrayElement(["CHECKING", "SAVINGS"]),
          draftDate: mmddyyyy(draft),
          futureDraftDate: "",
        },
        comments: "",
      },
      secrets: {
        // Fake and unique: one application per SSN.
        ssn: `${100 + ssnSerial++}-${faker.number.int({ min: 10, max: 99 })}-${faker.number.int({ min: 1000, max: 9999 })}`,
        dob: mmddyyyy(faker.date.birthdate({ min: 55, max: 80, mode: "age" })),
        medical: faker.helpers.arrayElement(["None reported", "High blood pressure", "Type 2 diabetes, controlled"]),
        routing: "011000015",
        account: digits(10),
      },
    };
  }

  const leader = [...crm.values()].find((c) => c.crm.role === "LEADER") ?? superAdmin;
  const writerActors = writers.map((w) => crm.get(w.email)).filter((w): w is CrmActor => !!w);
  const day = 24 * 60 * 60_000;
  let n = 0;
  for (const c of closers) {
    const closer = crm.get(c.email)!;
    const count = faker.number.int({ min: 3, max: 7 });
    for (let i = 0; i < count; i++) {
      const at = new Date(
        Date.now() - faker.number.int({ min: 0, max: 20 }) * day - faker.number.int({ min: 1, max: 8 }) * 3_600_000,
      );
      const { id } = await createLead(closer, at);
      const { form: f, secrets } = form();
      let { version } = await saveLead(closer, id, { version: 1, form: f, secrets }, at);
      const draft = faker.number.int({ min: 0, max: 9 }) === 0;
      if (draft) continue; // left as a draft
      ({ version } = await uploadDnc(closer, id, Readable.from(PNG)));
      n++;
      if (writerActors.length === 0) continue;
      // The closer picks the writing agent as they submit.
      const writer = faker.helpers.arrayElement(writerActors);
      await submitLead(closer, id, { version, writerId: writer.userId }, at);
      if (n % 5 === 0) continue; // the writing agent has not looked at it yet
      const outcome = faker.helpers.weightedArrayElement([
        { weight: 5, value: "DEAL_CLOSED" as const },
        { weight: 2, value: "VERIFIED" as const },
        { weight: 1, value: "CALL_AGAIN" as const },
        { weight: 1, value: "NOT_INTERESTED" as const },
        { weight: 2, value: null },
      ]);
      if (!outcome) continue; // with the writer, not decided yet
      const decided = new Date(at.getTime() + faker.number.int({ min: 20, max: 180 }) * 60_000);
      await recordOutcome(
        writer,
        id,
        { status: outcome, ...(outcome === "CALL_AGAIN" ? { at: new Date(Date.now() + 2 * day).toISOString() } : {}) },
        decided,
      );
    }
  }

  // A partner agency: its writing agents sign in at /a/truepromise-legacy and see only their own branded portal.
  const agency = await saveAgency(ownerActor, null, {
    name: "TruePromise&Legacy",
    slug: "truepromise-legacy",
    color: "#7c3aed",
    tagline: "Final expense writing agency",
    emailDomains: [AGENCY_DOMAIN],
  });
  const agencyCrm: CrmActor[] = [];
  for (const [i, name] of ["Maya Okafor", "Daniel Reyes", "Priya Nair"].entries()) {
    const email = `${i === 0 ? "manager1" : `writer${i}`}@${AGENCY_DOMAIN}`;
    const userId = await createUser(name, email, passwordHash);
    await inviteAgencyMember(ownerActor, agency.id, { email, manager: i === 0 });
    await acceptPendingInvites(userId, email);
    const actor = await loadActorById(userId, workspaceId);
    const { code: c } = await grantCrmAccess(superAdmin, { userId, role: "WRITER" });
    await activateCrm(actor, "seed", { code: c, pin: CRM_PIN });
    agencyCrm.push(await requireCrm(actor, "seed"));
  }
  for (let i = 0; i < 6; i++) {
    const closer = crm.get(faker.helpers.arrayElement(closers).email)!;
    const at = new Date(Date.now() - faker.number.int({ min: 0, max: 5 }) * day - 3_600_000);
    const { id } = await createLead(closer, at);
    const { form: f, secrets } = form();
    let { version } = await saveLead(closer, id, { version: 1, form: f, secrets }, at);
    ({ version } = await uploadDnc(closer, id, Readable.from(PNG)));
    // Closers send these straight to the agency's writers; two were then moved to the agency's queue by a leader.
    const writer = agencyCrm[1 + (i % 2)]!;
    await submitLead(closer, id, { version, writerId: writer.userId }, at);
    if (i < 2) await assignWriter(leader, id, { agencyId: agency.id });
    else if (i === 5) await recordOutcome(writer, id, { status: "VERIFIED" });
  }

  // A walkthrough of the round trip with the agency, all from one closer so it is easy to follow:
  // closer submits to a TruePromise&Legacy writer → the writer marks a status → the writer returns it to the closer.
  const walkCloserEmail = closers[0]!.email;
  const walkCloser = crm.get(walkCloserEmail)!;
  const [, tpWriter1, tpWriter2] = agencyCrm as [CrmActor, CrmActor, CrmActor];
  const walkthrough: {
    writer: CrmActor;
    status?: "UNABLE_TO_CONTACT" | "CALL_AGAIN" | "DEAL_CLOSED";
    comment?: string;
    returnReason?: string;
  }[] = [
    { writer: tpWriter1 }, // new in writer1's queue, waiting for them
    {
      writer: tpWriter1,
      status: "UNABLE_TO_CONTACT",
      returnReason: "Voicemail twice at the number on file. Please confirm the best number and a time to call.",
    },
    {
      writer: tpWriter2,
      status: "CALL_AGAIN",
      comment: "Client wants to talk it over with their daughter first.",
      returnReason: "Client asked for a call back on Thursday after 4 pm. Please re-confirm the beneficiary's name.",
    },
    { writer: tpWriter1, status: "DEAL_CLOSED", comment: "Policy written. Thanks for the clean application." },
  ];
  for (const step of walkthrough) {
    const at = new Date(Date.now() - 2 * 3_600_000);
    const { id } = await createLead(walkCloser, at);
    const { form: f, secrets } = form();
    let { version } = await saveLead(walkCloser, id, { version: 1, form: f, secrets }, at);
    ({ version } = await uploadDnc(walkCloser, id, Readable.from(PNG)));
    await submitLead(walkCloser, id, { version, writerId: step.writer.userId }, at);
    if (step.status) {
      await recordOutcome(step.writer, id, {
        status: step.status,
        ...(step.status === "CALL_AGAIN" ? { at: new Date(Date.now() + 2 * day).toISOString() } : {}),
      });
    }
    if (step.comment) await addComment(step.writer, id, { body: step.comment });
    if (step.returnReason) await returnToCloser(step.writer, id, { reason: step.returnReason });
  }

  const lines = ["\nCloser CRM (open it from the sidebar; the PIN for every seeded CRM account is " + CRM_PIN + "):"];
  lines.push(`  Super Admin ${owner.email}`);
  for (const [email, a] of crm) lines.push(`  ${a.crm.role.padEnd(11)} ${email}`);
  lines.push(`\nPartner agency TruePromise&Legacy (sign in at /a/truepromise-legacy):`);
  lines.push(`  Manager     manager1@${AGENCY_DOMAIN}`);
  lines.push(`  WRITER      writer1@${AGENCY_DOMAIN}, writer2@${AGENCY_DOMAIN}`);
  lines.push(
    `  Round trip to try: ${walkCloserEmail} (closer) sent 4 applications to TruePromise&Legacy writers. One is new in`,
    `  writer1's queue, two were marked and returned to the closer with a reason, and one is Deal Closed.`,
  );
  return lines;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
