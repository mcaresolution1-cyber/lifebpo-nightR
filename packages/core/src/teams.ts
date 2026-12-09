import { prisma, type TeamKind } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { conflict, forbidden, invalid, notFound } from "./errors";

export const TEAM_KINDS = ["DEPARTMENT", "LOCATION", "CAMPAIGN"] as const satisfies readonly TeamKind[];

export interface TeamDTO {
  id: string;
  kind: TeamKind;
  name: string;
  members: { userId: string; name: string; isLead: boolean }[];
}

const nameInput = z.string().trim().min(1, "Give the team a name.").max(60, "Keep the name under 60 characters.");
const uuid = z.string().uuid();

/** Teams with their members. Visible to people who manage members or can see the headcount. */
export async function listTeams(actor: Actor): Promise<TeamDTO[]> {
  if (!can(actor, "member.manage") && !can(actor, "headcount.view")) throw forbidden();
  const teams = await prisma.team.findMany({
    where: { workspaceId: actor.workspaceId },
    include: { members: { include: { user: { select: { name: true } } } } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  return teams.map((t) => ({
    id: t.id,
    kind: t.kind,
    name: t.name,
    members: t.members
      .map((m) => ({ userId: m.userId, name: m.user.name, isLead: m.isLead }))
      .sort((a, b) => Number(b.isLead) - Number(a.isLead) || a.name.localeCompare(b.name)),
  }));
}

async function loadTeam(actor: Actor, teamId: string) {
  assertCan(actor, "member.manage");
  if (!uuid.safeParse(teamId).success) throw notFound("Team not found.");
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team || team.workspaceId !== actor.workspaceId) throw notFound("Team not found.");
  return team;
}

async function audit(actor: Actor, action: string, teamId: string, meta: Record<string, unknown>) {
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action,
      targetType: "team",
      targetId: teamId,
      ip: actor.ip,
      meta,
    }),
  );
}

function uniqueName(e: unknown): never {
  if ((e as { code?: string }).code === "P2002") throw conflict("A team of that kind with that name already exists.");
  throw e;
}

export async function createTeam(actor: Actor, input: { kind: unknown; name: unknown }) {
  assertCan(actor, "member.manage");
  const kind = z.enum(TEAM_KINDS).safeParse(input.kind);
  if (!kind.success) throw invalid("Choose department, location or campaign.");
  const name = nameInput.safeParse(input.name);
  if (!name.success) throw invalid(name.error.issues[0]!.message);
  const team = await prisma.team
    .create({ data: { workspaceId: actor.workspaceId, kind: kind.data, name: name.data } })
    .catch(uniqueName);
  await audit(actor, "team.created", team.id, { kind: kind.data, name: name.data });
  return team;
}

export async function renameTeam(actor: Actor, teamId: string, nameRaw: unknown) {
  const team = await loadTeam(actor, teamId);
  const name = nameInput.safeParse(nameRaw);
  if (!name.success) throw invalid(name.error.issues[0]!.message);
  await prisma.team.update({ where: { id: team.id }, data: { name: name.data } }).catch(uniqueName);
  await audit(actor, "team.renamed", team.id, { from: team.name, to: name.data });
}

export async function deleteTeam(actor: Actor, teamId: string) {
  const team = await loadTeam(actor, teamId);
  await prisma.team.delete({ where: { id: team.id } });
  await audit(actor, "team.deleted", team.id, { kind: team.kind, name: team.name });
}

/** Adds people to a team (workspace members only), or updates whether they lead it. */
export async function addTeamMembers(actor: Actor, teamId: string, userIds: unknown, isLead = false) {
  const team = await loadTeam(actor, teamId);
  const ids = z.array(z.string().min(1)).max(500).safeParse(userIds);
  if (!ids.success || ids.data.length === 0) throw invalid("Choose people to add.");
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId: actor.workspaceId, userId: { in: ids.data } },
    select: { userId: true },
  });
  if (members.length !== new Set(ids.data).size) throw invalid("Some of those people are not in this workspace.");
  for (const { userId } of members) {
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: team.id, userId } },
      create: { teamId: team.id, userId, isLead },
      update: { isLead },
    });
  }
  await audit(actor, "team.members_added", team.id, { userIds: members.map((m) => m.userId), isLead });
}

export async function removeTeamMember(actor: Actor, teamId: string, userId: string) {
  const team = await loadTeam(actor, teamId);
  const { count } = await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId } });
  if (!count) throw notFound("That person is not in this team.");
  await audit(actor, "team.member_removed", team.id, { userId });
}

/** Team names for filters on the operations pages (names only; membership stays behind its own permissions). */
export async function teamOptions(actor: Actor): Promise<{ id: string; name: string; kind: (typeof TEAM_KINDS)[number] }[]> {
  if (actor.role === "GUEST") return [];
  return prisma.team.findMany({
    where: { workspaceId: actor.workspaceId },
    select: { id: true, name: true, kind: true },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
}
