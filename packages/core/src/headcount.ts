import { prisma, type MemberStatus, type Role, type WorkLocation } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan } from "./context";
import { forbidden, invalid, notFound } from "./errors";
import { canManageMember, ROLE_LABEL } from "./permissions";
import { peopleInScope } from "./scope";
import { csvFile } from "./csv";

export interface HeadcountRow {
  userId: string;
  name: string;
  email: string;
  role: Role;
  jobTags: string[];
  location: WorkLocation;
  extension: string | null;
  joinedOn: string;
  status: MemberStatus;
  departments: string[];
  campaigns: string[];
  sites: string[];
}

/** The headcount directory, limited to the people my role reaches (an HOD: their departments). */
export async function listHeadcount(actor: Actor): Promise<HeadcountRow[]> {
  assertCan(actor, "headcount.view");
  const people = await peopleInScope(actor, "headcount.view");
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId: actor.workspaceId, ...(people === "all" ? {} : { userId: { in: [...people] } }) },
    include: {
      user: {
        select: {
          name: true,
          email: true,
          teamMemberships: { where: { team: { workspaceId: actor.workspaceId } }, select: { team: true } },
        },
      },
    },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((m) => {
    const teams = m.user.teamMemberships.map((t) => t.team);
    const names = (kind: string) =>
      teams
        .filter((t) => t.kind === kind)
        .map((t) => t.name)
        .sort();
    return {
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      jobTags: m.jobTags,
      location: m.location,
      extension: m.extension,
      joinedOn: m.joinedOn.toISOString().slice(0, 10),
      status: m.status,
      departments: names("DEPARTMENT"),
      campaigns: names("CAMPAIGN"),
      sites: names("LOCATION"),
    };
  });
}

/** CSV export of the directory. Every export is written to the audit log. */
export async function headcountCsv(actor: Actor): Promise<string> {
  assertCan(actor, "headcount.export");
  const rows = await listHeadcount(actor);
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "headcount.exported",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: { rows: rows.length },
    }),
  );
  const header = [
    "Name",
    "Email",
    "Role",
    "Job titles",
    "Location",
    "Site",
    "Extension",
    "Department",
    "Campaign",
    "Status",
    "Joined on",
  ];
  const lines = rows.map((r) => [
    r.name,
    r.email,
    ROLE_LABEL[r.role],
    r.jobTags.join("; "),
    r.location === "WFH" ? "Work from home" : "Office",
    r.sites.join("; "),
    r.extension ?? "",
    r.departments.join("; "),
    r.campaigns.join("; "),
    r.status === "ACTIVE" ? "Active" : "Deactivated",
    r.joinedOn,
  ]);
  return csvFile(header, lines);
}

const profileInput = z.object({
  location: z.enum(["OFFICE", "WFH"]).optional(),
  extension: z
    .string()
    .trim()
    .max(20, "Extensions are at most 20 characters.")
    .regex(/^[0-9#*+ -]*$/, "Extensions use digits only.")
    .transform((v) => v || null)
    .nullable()
    .optional(),
  joinedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2025-01-31.")
    .optional(),
});

/** Location, extension and joining date of a member (people managers, for people below them). */
export async function updateMemberProfile(actor: Actor, userId: string, input: unknown) {
  assertCan(actor, "member.manage");
  const parsed = profileInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid details.");
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: actor.workspaceId, userId } },
  });
  if (!member) throw notFound("Member not found.");
  if (userId !== actor.userId && !canManageMember(actor.role, member.role)) throw forbidden();
  const data = {
    ...(parsed.data.location ? { location: parsed.data.location } : {}),
    ...(parsed.data.extension !== undefined ? { extension: parsed.data.extension } : {}),
    ...(parsed.data.joinedOn ? { joinedOn: new Date(`${parsed.data.joinedOn}T00:00:00Z`) } : {}),
  };
  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.update({ where: { id: member.id }, data });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "member.profile_changed",
      targetType: "user",
      targetId: userId,
      ip: actor.ip,
      meta: parsed.data,
    });
  });
}
