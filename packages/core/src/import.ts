import { prisma, type Prisma, type Role, type TeamKind } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { parseCsv } from "./csv";
import { isCompanyEmail, normalizeEmail } from "./email-policy";
import { invalid } from "./errors";
import { type CreatedInvite, createInvite } from "./invites";
import { jobTagsSchema } from "./job-titles";
import { canAssignRole, ROLE_LABEL, ROLES } from "./permissions";

export const IMPORT_MAX_ROWS = 500;

/** Saved on the invite and applied when the person joins. */
export interface InviteProfile {
  location?: "OFFICE" | "WFH";
  extension?: string;
  jobTags?: string[];
  joinedOn?: string;
  teamIds?: string[];
}

export interface ImportRow {
  line: number;
  email: string;
  role: Role;
  profile: InviteProfile;
  /** Teams by kind and name (created on import when missing). */
  teams: { kind: TeamKind; name: string }[];
  error: string | null;
}

const HEADERS: Record<string, string> = {
  email: "email",
  "e-mail": "email",
  role: "role",
  location: "location",
  extension: "extension",
  ext: "extension",
  "job titles": "jobTags",
  "job title": "jobTags",
  department: "department",
  campaign: "campaign",
  site: "site",
  "joined on": "joinedOn",
  "joining date": "joinedOn",
};

function roleFrom(v: string): Role | null {
  const t = v
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!t) return "AGENT";
  if ((ROLES as readonly string[]).includes(t)) return t as Role;
  const byLabel = ROLES.find(
    (r) => ROLE_LABEL[r].toUpperCase().replace(/\s+/g, "_") === t || (r === "HOD" && t === "HEAD_OF_DEPARTMENT"),
  );
  return byLabel ?? null;
}

const list = (v: string | undefined) =>
  (v ?? "")
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Reads a people CSV (header row required; columns: email, role, location, extension, job titles, department,
 * campaign, site, joined on). Each row is checked as an invite would be; nothing is written.
 */
export async function previewImport(actor: Actor, csv: unknown): Promise<ImportRow[]> {
  assertCan(actor, "member.invite");
  if (typeof csv !== "string" || !csv.trim()) throw invalid("Choose a CSV file.");
  if (csv.length > 1_000_000) throw invalid("The file is too large (1 MB at most).");
  const [head, ...rows] = parseCsv(csv);
  if (!head) throw invalid("The file is empty.");
  const cols = head.map((h) => HEADERS[h.trim().toLowerCase()] ?? null);
  if (!cols.includes("email")) throw invalid('The first row must name the columns, including "email".');
  if (rows.length > IMPORT_MAX_ROWS) throw invalid(`At most ${IMPORT_MAX_ROWS} people per file.`);

  const existing = new Set(
    (
      await prisma.workspaceMember.findMany({
        where: { workspaceId: actor.workspaceId },
        select: { user: { select: { email: true } } },
      })
    ).map((m) => m.user.email),
  );
  const seen = new Set<string>();
  return rows.map((cells, i) => {
    const get = (key: string) => {
      const idx = cols.indexOf(key);
      return idx >= 0 ? (cells[idx] ?? "").trim() : "";
    };
    const email = normalizeEmail(get("email"));
    const role = roleFrom(get("role"));
    const fail = (error: string): ImportRow => ({ line: i + 2, email, role: role ?? "AGENT", profile: {}, teams: [], error });
    if (!z.string().email().safeParse(email).success) return fail("Not a valid email address.");
    if (!isCompanyEmail(email)) return fail("Not a company email address.");
    if (seen.has(email)) return fail("Listed twice in this file.");
    seen.add(email);
    if (existing.has(email)) return fail("Already a member.");
    if (!role) return fail(`Unknown role "${get("role")}".`);
    if (!canAssignRole(actor.role, role) || !can(actor, role === "GUEST" ? "member.invite.guest" : "member.invite"))
      return fail(`You cannot invite people as ${ROLE_LABEL[role]}.`);

    const profile: InviteProfile = {};
    const loc = get("location").toLowerCase();
    if (loc) {
      if (/^(office|onsite|on-site)$/.test(loc)) profile.location = "OFFICE";
      else if (/^(wfh|remote|home|work from home)$/.test(loc)) profile.location = "WFH";
      else return fail('Location must be "Office" or "WFH".');
    }
    const ext = get("extension");
    if (ext) {
      if (!/^[0-9#*+ -]{1,20}$/.test(ext)) return fail("Extensions use digits only.");
      profile.extension = ext;
    }
    const tags = jobTagsSchema.safeParse(list(get("jobTags")));
    if (!tags.success) return fail(tags.error.issues[0]?.message ?? "Invalid job titles.");
    if (tags.data.length) profile.jobTags = tags.data;
    const joined = get("joinedOn");
    if (joined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(joined) || Number.isNaN(Date.parse(joined)))
        return fail("Joining date must look like 2025-01-31.");
      profile.joinedOn = joined;
    }
    const teams = [
      ...list(get("department")).map((name) => ({ kind: "DEPARTMENT" as const, name })),
      ...list(get("campaign")).map((name) => ({ kind: "CAMPAIGN" as const, name })),
      ...list(get("site")).map((name) => ({ kind: "LOCATION" as const, name })),
    ];
    if (teams.some((t) => t.name.length > 60)) return fail("Team names are at most 60 characters.");
    if (teams.length && !can(actor, "member.manage")) return fail("Only people managers can place people in teams.");
    return { line: i + 2, email, role, profile, teams, error: null };
  });
}

/** Creates invites for every valid row (rows with errors are skipped) and returns them, with their links' tokens. */
export async function importInvites(actor: Actor, csv: unknown): Promise<{ invites: CreatedInvite[]; skipped: ImportRow[] }> {
  const rows = await previewImport(actor, csv);
  const ok = rows.filter((r) => !r.error);
  const teamIds = new Map<string, string>();
  for (const t of ok.flatMap((r) => r.teams)) {
    const key = `${t.kind}:${t.name.toLowerCase()}`;
    if (teamIds.has(key)) continue;
    const found = await prisma.team.findFirst({
      where: { workspaceId: actor.workspaceId, kind: t.kind, name: { equals: t.name, mode: "insensitive" } },
    });
    const team = found ?? (await prisma.team.create({ data: { workspaceId: actor.workspaceId, kind: t.kind, name: t.name } }));
    teamIds.set(key, team.id);
  }
  const invites: CreatedInvite[] = [];
  for (const r of ok) {
    const invite = await createInvite(actor, { email: r.email, role: r.role });
    const ids = r.teams.map((t) => teamIds.get(`${t.kind}:${t.name.toLowerCase()}`)!);
    const profile: InviteProfile = { ...r.profile, ...(ids.length ? { teamIds: [...new Set(ids)] } : {}) };
    if (Object.keys(profile).length)
      await prisma.invite.update({ where: { id: invite.id }, data: { profile: profile as Prisma.InputJsonValue } });
    invites.push(invite);
  }
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "member.bulk_import",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip,
      meta: { invited: invites.length, skipped: rows.length - ok.length },
    }),
  );
  return { invites, skipped: rows.filter((r) => r.error) };
}

/** Applies an invite's saved profile to the new membership (inside the accepting transaction). */
export async function applyInviteProfile(tx: Prisma.TransactionClient, memberId: string, workspaceId: string, raw: unknown) {
  if (!raw || typeof raw !== "object") return;
  const p = raw as InviteProfile;
  await tx.workspaceMember.update({
    where: { id: memberId },
    data: {
      ...(p.location === "OFFICE" || p.location === "WFH" ? { location: p.location } : {}),
      ...(typeof p.extension === "string" ? { extension: p.extension.slice(0, 20) } : {}),
      ...(Array.isArray(p.jobTags) ? { jobTags: p.jobTags.map(String).slice(0, 10) } : {}),
      ...(typeof p.joinedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.joinedOn)
        ? { joinedOn: new Date(`${p.joinedOn}T00:00:00Z`) }
        : {}),
    },
  });
  if (Array.isArray(p.teamIds) && p.teamIds.length) {
    const member = await tx.workspaceMember.findUniqueOrThrow({ where: { id: memberId }, select: { userId: true } });
    const teams = await tx.team.findMany({ where: { id: { in: p.teamIds.map(String) }, workspaceId }, select: { id: true } });
    for (const t of teams)
      await tx.teamMember.upsert({
        where: { teamId_userId: { teamId: t.id, userId: member.userId } },
        create: { teamId: t.id, userId: member.userId },
        update: {},
      });
  }
}
