/**
 * Development seed with fake data only. Refuses to run when NODE_ENV=production.
 * Creates workspace "demo" with teams and people on the first ALLOWED_EMAIL_DOMAINS domain.
 * Every seeded account uses the password printed at the end.
 */
import "./load-env";
import { randomUUID } from "node:crypto";
import { faker } from "@faker-js/faker";
import {
  createChannel,
  createNote,
  createPoll,
  createLead,
  createTodo,
  getAllowedDomains,
  loadActorById,
  localDay,
  moveLead,
  piiConfigured,
  saveShift,
  setRoster,
  setTarget,
  periodStart,
  addDays,
  ROLES,
  sendMessage,
  addStarterWorkflows,
  listWorkflowTemplates,
  submitWorkflowRequest,
} from "@teamhub/core";
import { prisma, type Role } from "@teamhub/db";
import { hashPassword } from "better-auth/crypto";

const PASSWORD = "Demo-Password-123";
const SLUG = "demo";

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
    { role: "HOD", count: 2, tags: [] },
    { role: "MANAGER", count: 3, tags: [] },
    { role: "TEAM_LEAD", count: 4, tags: [] },
    { role: "AGENT", count: 24, tags: ["Closer", "Verifier", "Validator", "Fronter"] },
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

  // Operations: shifts with this week's roster, campaign leads with fake customers, and targets.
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

  const solarPeople = await teamOf(solarTeam.id);
  await setTarget(ownerActor, { teamId: solarTeam.id, metric: "LEADS_CONVERTED", period: "DAY", value: 5, perPerson: 1 });
  await setTarget(ownerActor, { teamId: solarTeam.id, metric: "LEADS_CREATED", period: "WEEK", value: 40 });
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

  if (piiConfigured()) {
    const leadsChannel = await createChannel(ownerActor, {
      name: "solar-leads",
      category: "PROJECT",
      purpose: "Solar Day lead updates",
      memberIds: solarPeople,
    });
    const solarAgents = accounts.filter((a) => a.role === "AGENT" && solarPeople.includes(a.userId));
    const path = ["VERIFICATION", "VALIDATION", "CLOSER", "CONVERTED"] as const;
    for (let i = 0; i < 8 && solarAgents.length; i++) {
      const creator = await loadActorById(solarAgents[i % solarAgents.length]!.userId, ws.id);
      // 555-01xx numbers are reserved for fiction.
      const lead = await createLead(creator, {
        customerName: faker.person.fullName(),
        phone: `+1 202 555 01${String(10 + i).padStart(2, "0")}`,
        dob: faker.date.birthdate({ min: 30, max: 75, mode: "age" }).toISOString().slice(0, 10),
        address: `${faker.location.streetAddress()}, ${faker.location.city()}`,
        conversationId: leadsChannel.id,
        campaignId: solarTeam.id,
      });
      for (const stage of path.slice(0, i % 5)) await moveLead(creator, lead.id, { stage });
    }
  }

  console.log(`\nSeeded workspace "${ws.name}" at /w/${SLUG} with ${accounts.length} people.`);
  for (const role of ROLES) {
    const first = accounts.find((a) => a.role === role);
    if (first) console.log(`  ${role.padEnd(10)} ${first.email}`);
  }
  console.log(`\nPassword for every seeded account: ${PASSWORD}\n`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
