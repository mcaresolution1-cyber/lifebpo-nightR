import { type Prisma, prisma, type Role, type WorkflowDutyKind, type WorkflowRequest } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can } from "./context";
import { conflict, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { notifyUser } from "./notifications";
import { ROLE_LABEL, ROLE_RANK, ROLES } from "./permissions";

/**
 * Workflows: request forms (leave, IT support, expense, hiring…) that go through approval steps in order.
 * A template defines the form's fields and the steps; each step is decided by one eligible approver. Requests copy
 * the template when submitted, so editing a template never changes requests already in flight.
 */

// ── Template definitions ───────────────────────────────────────────────────────────────────────────

export const FIELD_TYPES = ["text", "textarea", "number", "date", "select", "checkbox"] as const;

const fieldDef = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Field ids use lowercase letters, digits and underscores."),
    label: z.string().trim().min(1, "Every field needs a label.").max(100, "Field labels can be at most 100 characters."),
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
    help: z.string().trim().max(200).optional(),
  })
  .refine((f) => f.type !== "select" || (f.options?.length ?? 0) >= 2, "Choice fields need at least two options.");

/** Approval duties that are not workspace roles; an admin assigns who holds each (Admin console → Workflows). */
export const WORKFLOW_DUTIES = ["HR", "IT", "FINANCE"] as const satisfies readonly WorkflowDutyKind[];
export const DUTY_LABEL: Record<WorkflowDutyKind, string> = { HR: "HR", IT: "IT", FINANCE: "Finance" };

/**
 * Who decides a step: a named person, anyone with a role (or higher), a lead of one of the requester's teams, or the
 * people assigned a duty (HR, IT, Finance). See `resolveApprovers` for what happens when nobody fits.
 */
const stepDef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), name: z.string().trim().max(60).optional(), userId: z.string().min(1).max(64) }),
  z.object({
    kind: z.literal("role"),
    name: z.string().trim().max(60).optional(),
    role: z.enum(ROLES).refine((r) => r !== "GUEST"),
  }),
  z.object({
    kind: z.literal("team_lead"),
    name: z.string().trim().max(60).optional(),
    teamKind: z.enum(["DEPARTMENT", "LOCATION", "CAMPAIGN"]).nullable().default(null),
  }),
  z.object({ kind: z.literal("duty"), name: z.string().trim().max(60).optional(), duty: z.enum(WORKFLOW_DUTIES) }),
]);

export type WorkflowField = z.output<typeof fieldDef>;
export type WorkflowStep = z.output<typeof stepDef>;

const templateInput = z.object({
  name: z.string().trim().min(1, "Name the workflow.").max(80, "Names can be at most 80 characters."),
  description: z.string().trim().max(500, "Descriptions can be at most 500 characters.").default(""),
  fields: z.array(fieldDef).min(1, "Add at least one field.").max(30, "Forms can have at most 30 fields."),
  steps: z.array(stepDef).min(1, "Add at least one approval step.").max(8, "Workflows can have at most 8 steps."),
  active: z.boolean().default(true),
});

export interface WorkflowTemplateDTO {
  id: string;
  name: string;
  description: string;
  fields: WorkflowField[];
  steps: (WorkflowStep & { label: string })[];
  active: boolean;
}

export interface WorkflowActionDTO {
  id: string;
  kind: "SUBMITTED" | "APPROVED" | "REJECTED" | "COMMENTED" | "CANCELLED";
  step: number | null;
  actorName: string;
  comment: string;
  createdAt: string;
}

export interface WorkflowRequestDTO {
  id: string;
  ref: string;
  templateName: string;
  requesterId: string;
  requesterName: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  currentStep: number;
  steps: { label: string; state: "done" | "current" | "waiting" | "rejected" | "skipped"; note?: string }[];
  fields: WorkflowField[];
  answers: Record<string, string | number | boolean | null>;
  /** Short summary from the first answered field, for lists. */
  summary: string;
  createdAt: string;
  completedAt: string | null;
  /** What the viewer may do now. */
  canDecide: boolean;
  canCancel: boolean;
  actions?: WorkflowActionDTO[];
}

const requestRef = (n: number) => `R-${n}`;

async function stepLabels(steps: WorkflowStep[]): Promise<string[]> {
  const ids = steps.flatMap((s) => (s.kind === "person" ? [s.userId] : []));
  const names = new Map(
    (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
  );
  return steps.map((s) => {
    if (s.name) return s.name;
    if (s.kind === "person") return names.get(s.userId) ?? "A former member";
    if (s.kind === "role") return s.role === "OWNER" ? "Super Admin" : `${ROLE_LABEL[s.role]} or above`;
    if (s.kind === "duty") return DUTY_LABEL[s.duty];
    return s.teamKind === "DEPARTMENT"
      ? "Head of the requester's department"
      : s.teamKind === "CAMPAIGN"
        ? "Lead of the requester's campaign"
        : "Requester's team lead";
  });
}

function toTemplateDTO(
  t: { id: string; name: string; description: string; fields: unknown; steps: unknown; active: boolean },
  labels: string[],
): WorkflowTemplateDTO {
  const steps = t.steps as WorkflowStep[];
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    fields: t.fields as WorkflowField[],
    steps: steps.map((s, i) => ({ ...s, label: labels[i] ?? "" })),
    active: t.active,
  };
}

function changed(workspaceId: string) {
  realtime().toWorkspaces([workspaceId], "ops:changed", { area: "workflows" });
}

// ── Templates ──────────────────────────────────────────────────────────────────────────────────────

/** Active forms anyone (but guests) can fill in; with `all`, inactive ones too (for workflow admins). */
export async function listWorkflowTemplates(actor: Actor, opts: { all?: boolean } = {}): Promise<WorkflowTemplateDTO[]> {
  if (actor.role === "GUEST") return [];
  if (opts.all) assertCan(actor, "workspace.manage");
  const rows = await prisma.workflowTemplate.findMany({
    where: { workspaceId: actor.workspaceId, ...(opts.all ? {} : { active: true }) },
    orderBy: { name: "asc" },
  });
  return Promise.all(rows.map(async (r) => toTemplateDTO(r, await stepLabels(r.steps as WorkflowStep[]))));
}

async function validateSteps(workspaceId: string, steps: WorkflowStep[]) {
  const people = steps.flatMap((s) => (s.kind === "person" ? [s.userId] : []));
  if (!people.length) return;
  const n = await prisma.workspaceMember.count({
    where: { workspaceId, userId: { in: [...new Set(people)] }, status: "ACTIVE", role: { not: "GUEST" } },
  });
  if (n !== new Set(people).size) throw invalid("Approvers must be active members of this workspace.");
}

export async function saveWorkflowTemplate(actor: Actor, id: string | null, input: unknown): Promise<WorkflowTemplateDTO> {
  assertCan(actor, "workspace.manage");
  const parsed = templateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the workflow.");
  const d = parsed.data;
  if (new Set(d.fields.map((f) => f.id)).size !== d.fields.length) throw invalid("Two fields have the same id.");
  await validateSteps(actor.workspaceId, d.steps);
  const data = {
    name: d.name,
    description: d.description,
    fields: d.fields as Prisma.InputJsonValue,
    steps: d.steps as Prisma.InputJsonValue,
    active: d.active,
  };
  try {
    const row = await prisma.$transaction(async (tx) => {
      const t = id
        ? await tx.workflowTemplate.update({ where: { id, workspaceId: actor.workspaceId }, data })
        : await tx.workflowTemplate.create({ data: { ...data, workspaceId: actor.workspaceId, createdById: actor.userId } });
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: id ? "workflow.template_updated" : "workflow.template_created",
        targetType: "workflow",
        targetId: t.id,
        meta: { name: d.name, fields: d.fields.length, steps: d.steps.length, active: d.active },
      });
      return t;
    });
    changed(actor.workspaceId);
    return toTemplateDTO(row, await stepLabels(d.steps));
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") throw conflict("A workflow with that name already exists.");
    if (code === "P2025") throw notFound("Workflow not found.");
    throw e;
  }
}

/** Starter forms for a contact center; any that already exist (by name) are left alone. */
export const STARTER_WORKFLOWS: z.input<typeof templateInput>[] = [
  {
    name: "Leave request",
    description: "Annual, sick or casual leave. Your team lead approves, then HR.",
    fields: [
      {
        id: "leave_type",
        label: "Type of leave",
        type: "select",
        required: true,
        options: ["Annual", "Sick", "Casual", "Unpaid"],
      },
      { id: "from", label: "First day", type: "date", required: true },
      { id: "to", label: "Last day", type: "date", required: true },
      { id: "reason", label: "Reason", type: "textarea", required: false },
    ],
    steps: [
      { kind: "team_lead", teamKind: null },
      { kind: "duty", duty: "HR", name: "HR" },
    ],
  },
  {
    name: "IT support",
    description: "Headset, PC, login or dialer problems.",
    fields: [
      {
        id: "category",
        label: "Category",
        type: "select",
        required: true,
        options: ["Headset", "PC or laptop", "Login or password", "Dialer", "Other"],
      },
      { id: "details", label: "What is wrong?", type: "textarea", required: true },
      { id: "station", label: "Desk or station number", type: "text", required: false },
      { id: "urgent", label: "I cannot take calls until this is fixed", type: "checkbox", required: false },
    ],
    steps: [{ kind: "duty", duty: "IT", name: "IT" }],
  },
  {
    name: "Expense claim",
    description: "Claim back money spent for work.",
    fields: [
      { id: "purpose", label: "What was it for?", type: "text", required: true },
      { id: "amount", label: "Amount (PKR)", type: "number", required: true },
      { id: "date", label: "Date spent", type: "date", required: true },
      { id: "notes", label: "Notes", type: "textarea", required: false },
    ],
    steps: [
      { kind: "role", role: "MANAGER", name: "Manager" },
      { kind: "duty", duty: "FINANCE", name: "Finance" },
    ],
  },
  {
    name: "Hiring request",
    description: "Ask for new seats on a campaign.",
    fields: [
      { id: "campaign", label: "Campaign", type: "text", required: true },
      {
        id: "role",
        label: "Role",
        type: "select",
        required: true,
        options: ["Closer", "Verifier", "Writing Agent", "QA", "Team Lead"],
      },
      { id: "seats", label: "Number of seats", type: "number", required: true },
      { id: "start", label: "Needed by", type: "date", required: true },
      { id: "why", label: "Why are they needed?", type: "textarea", required: true },
    ],
    steps: [
      { kind: "team_lead", teamKind: "DEPARTMENT", name: "Head of department" },
      { kind: "role", role: "OWNER", name: "Super Admin" },
    ],
  },
];

export async function addStarterWorkflows(actor: Actor): Promise<number> {
  assertCan(actor, "workspace.manage");
  const existing = new Set(
    (await prisma.workflowTemplate.findMany({ where: { workspaceId: actor.workspaceId }, select: { name: true } })).map((t) =>
      t.name.toLowerCase(),
    ),
  );
  let added = 0;
  for (const t of STARTER_WORKFLOWS) {
    if (existing.has(t.name.toLowerCase())) continue;
    await saveWorkflowTemplate(actor, null, t);
    added++;
  }
  return added;
}

// ── Approvers ──────────────────────────────────────────────────────────────────────────────────────

interface Ctx {
  workspaceId: string;
  requesterId: string;
}

/** The people a step names, before any fallback: active, not guests, never the requester. */
async function namedApprovers(step: WorkflowStep, ctx: Ctx): Promise<string[]> {
  const active = { workspaceId: ctx.workspaceId, status: "ACTIVE" as const, user: { isActive: true } };
  let ids: string[];
  if (step.kind === "person") ids = [step.userId];
  else if (step.kind === "role") {
    // HR is a people-operations role, not part of the approval line: "Manager or above" does not include it.
    const roles = ROLES.filter(
      (r) => r !== "GUEST" && (r !== "HR" || step.role === "HR") && ROLE_RANK[r] <= ROLE_RANK[step.role],
    );
    ids = (await prisma.workspaceMember.findMany({ where: { ...active, role: { in: roles } }, select: { userId: true } })).map(
      (m) => m.userId,
    );
  } else if (step.kind === "duty") {
    ids = (
      await prisma.workflowDuty.findMany({ where: { workspaceId: ctx.workspaceId, duty: step.duty }, select: { userId: true } })
    ).map((d) => d.userId);
  } else {
    ids = (
      await prisma.teamMember.findMany({
        where: {
          isLead: true,
          team: {
            workspaceId: ctx.workspaceId,
            ...(step.teamKind ? { kind: step.teamKind } : {}),
            members: { some: { userId: ctx.requesterId } },
          },
        },
        select: { userId: true },
      })
    ).map((m) => m.userId);
  }
  const live = await prisma.workspaceMember.findMany({
    where: { ...active, userId: { in: ids }, role: { not: "GUEST" } },
    select: { userId: true },
  });
  return [...new Set(live.map((m) => m.userId))].filter((id) => id !== ctx.requesterId);
}

/**
 * How a step's approvers were found: the people it names ("assigned"); nobody holds what it names yet, so the
 * workspace's Owners and Admins decide ("fallback"); or the requester is the only Owner and nobody else can, so they
 * decide their own request ("owner_self"). A request can always be decided by someone with authority.
 */
export type ApproverSource = "assigned" | "fallback" | "owner_self";

export interface ResolvedApprovers {
  ids: string[];
  source: ApproverSource;
}

/** Owners and Admins, who decide any step nobody else can (never the requester). */
async function fallbackApprovers(step: WorkflowStep, ctx: Ctx): Promise<string[]> {
  // A step that needs the Owner falls back only to Owners: an Admin never decides above their role.
  const roles: Role[] = step.kind === "role" && step.role === "OWNER" ? ["OWNER"] : ["OWNER", "ADMIN"];
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId: ctx.workspaceId, status: "ACTIVE", user: { isActive: true }, role: { in: roles } },
    select: { userId: true },
  });
  return rows.map((m) => m.userId).filter((id) => id !== ctx.requesterId);
}

type ResolveCache = Map<string, Promise<ResolvedApprovers>>;

export async function resolveApprovers(step: WorkflowStep, ctx: Ctx, cache?: ResolveCache): Promise<ResolvedApprovers> {
  const key = `${ctx.workspaceId}|${ctx.requesterId}|${JSON.stringify(step)}`;
  const hit = cache?.get(key);
  if (hit) return hit;
  const run = (async (): Promise<ResolvedApprovers> => {
    const named = await namedApprovers(step, ctx);
    if (named.length) return { ids: named, source: "assigned" };
    const fallback = await fallbackApprovers(step, ctx);
    if (fallback.length) return { ids: fallback, source: "fallback" };
    const requester = await prisma.workspaceMember.findFirst({
      where: { workspaceId: ctx.workspaceId, userId: ctx.requesterId, status: "ACTIVE", role: "OWNER" },
      select: { userId: true },
    });
    return { ids: requester ? [requester.userId] : [], source: requester ? "owner_self" : "assigned" };
  })();
  cache?.set(key, run);
  return run;
}

/** Whether a person may decide a step of someone's request (their own only as the workspace's only Owner). */
async function eligible(userId: string, role: Role, step: WorkflowStep, ctx: Ctx, cache?: ResolveCache): Promise<boolean> {
  if (role === "GUEST") return false;
  return (await resolveApprovers(step, ctx, cache)).ids.includes(userId);
}

/** Everyone who may decide a step (for notifications). */
async function approversFor(step: WorkflowStep, ctx: Ctx): Promise<string[]> {
  return (await resolveApprovers(step, ctx)).ids;
}

/** Where an admin fixes a step that nobody can decide, by kind. */
export function unresolvedStepMessage(step: WorkflowStep, label: string): string {
  if (step.kind === "duty")
    return `Nobody can approve the “${label}” step: no one holds the ${DUTY_LABEL[step.duty]} duty yet. Assign someone in Admin console → Workflows → Approvers.`;
  if (step.kind === "team_lead")
    return `Nobody can approve the “${label}” step: none of your teams has a lead yet. Mark a lead in Admin console → Teams.`;
  if (step.kind === "person")
    return `Nobody can approve the “${label}” step: that approver is no longer an active member. Edit the workflow in Admin console → Workflows.`;
  return `Nobody else can approve the “${label}” step. Give someone that role in Admin console → Members.`;
}

/** Per-step note shown on a request when its approver came from a fallback. */
function sourceNote(source: ApproverSource, step: WorkflowStep): string | undefined {
  if (source === "fallback")
    return step.kind === "role"
      ? undefined
      : step.kind === "duty"
        ? `Nobody holds the ${DUTY_LABEL[step.duty]} duty yet, so a Super Admin or Admin decides this step.`
        : step.kind === "team_lead"
          ? "No team lead is set for the requester yet, so a Super Admin or Admin decides this step."
          : "That approver is no longer here, so a Super Admin or Admin decides this step.";
  if (source === "owner_self") return "Nobody else can decide this step, so the Super Admin who sent it decides it.";
  return undefined;
}

// ── Approver duties (HR, IT, Finance) ─────────────────────────────────────────────────────────────

export interface WorkflowDutiesDTO {
  duties: { duty: WorkflowDutyKind; label: string; people: { userId: string; name: string }[] }[];
  /** Teams with their leads, so admins see who "team lead" and "head of department" steps go to. */
  teams: { id: string; name: string; kind: string; leads: { userId: string; name: string }[]; members: number }[];
  /** Duties and lead steps that active workflows use but nobody holds yet (Owners and Admins decide those for now). */
  gaps: string[];
}

export async function listWorkflowDuties(actor: Actor): Promise<WorkflowDutiesDTO> {
  assertCan(actor, "workspace.manage");
  const [rows, teams, templates] = await Promise.all([
    prisma.workflowDuty.findMany({
      where: {
        workspaceId: actor.workspaceId,
        user: { memberships: { some: { workspaceId: actor.workspaceId, status: "ACTIVE" } } },
      },
      include: { user: { select: { name: true } } },
      orderBy: { assignedAt: "asc" },
    }),
    prisma.team.findMany({
      where: { workspaceId: actor.workspaceId },
      include: { members: { include: { user: { select: { name: true } } } } },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
    }),
    prisma.workflowTemplate.findMany({ where: { workspaceId: actor.workspaceId, active: true }, select: { steps: true } }),
  ]);
  const duties = WORKFLOW_DUTIES.map((duty) => ({
    duty,
    label: DUTY_LABEL[duty],
    people: rows.filter((r) => r.duty === duty).map((r) => ({ userId: r.userId, name: r.user.name })),
  }));
  const steps = templates.flatMap((t) => t.steps as WorkflowStep[]);
  const gaps: string[] = [];
  for (const d of duties)
    if (!d.people.length && steps.some((s) => s.kind === "duty" && s.duty === d.duty)) gaps.push(`${d.label} duty`);
  const leadKinds = new Set(steps.flatMap((s) => (s.kind === "team_lead" ? [s.teamKind ?? "ANY"] : [])));
  for (const kind of leadKinds) {
    const relevant = teams.filter((t) => kind === "ANY" || t.kind === kind);
    if (!relevant.some((t) => t.members.some((m) => m.isLead)))
      gaps.push(kind === "DEPARTMENT" ? "Head of department (a lead on a department team)" : "Team lead (a lead on a team)");
  }
  return {
    duties,
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      members: t.members.length,
      leads: t.members.filter((m) => m.isLead).map((m) => ({ userId: m.userId, name: m.user.name })),
    })),
    gaps,
  };
}

const dutyInput = z.object({ duty: z.enum(WORKFLOW_DUTIES), userIds: z.array(z.string().min(1).max(64)).max(50) });

/** Sets who holds a duty (the full list). Steps of that kind go to them from now on, including requests in flight. */
export async function setWorkflowDuty(actor: Actor, input: unknown): Promise<WorkflowDutiesDTO> {
  assertCan(actor, "workspace.manage");
  const parsed = dutyInput.safeParse(input);
  if (!parsed.success) throw invalid("Choose a duty and the people who hold it.");
  const { duty } = parsed.data;
  const userIds = [...new Set(parsed.data.userIds)];
  const ok = await prisma.workspaceMember.count({
    where: { workspaceId: actor.workspaceId, userId: { in: userIds }, status: "ACTIVE", role: { not: "GUEST" } },
  });
  if (ok !== userIds.length) throw invalid("Approvers must be active members of this workspace (not guests).");
  await prisma.$transaction(async (tx) => {
    await tx.workflowDuty.deleteMany({ where: { workspaceId: actor.workspaceId, duty, userId: { notIn: userIds } } });
    await tx.workflowDuty.createMany({
      data: userIds.map((userId) => ({ workspaceId: actor.workspaceId, duty, userId })),
      skipDuplicates: true,
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "workflow.duty_assigned",
      targetType: "workflow_duty",
      targetId: duty,
      meta: { duty, userIds },
    });
  });
  changed(actor.workspaceId);
  return listWorkflowDuties(actor);
}

// ── Requests ───────────────────────────────────────────────────────────────────────────────────────

type Answer = string | number | boolean | null;

/** Checks answers against the form's fields; unknown keys are dropped. */
export function validateAnswers(fields: WorkflowField[], raw: unknown): Record<string, Answer> {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, Answer> = {};
  for (const f of fields) {
    const v = input[f.id];
    const empty = v === undefined || v === null || v === "" || (f.type === "checkbox" && v === false);
    if (empty) {
      if (f.required) throw invalid(`Fill in “${f.label}”.`);
      out[f.id] = f.type === "checkbox" ? false : null;
      continue;
    }
    switch (f.type) {
      case "text":
      case "textarea": {
        const max = f.type === "text" ? 300 : 4000;
        if (typeof v !== "string" || v.trim().length > max) throw invalid(`“${f.label}” can be at most ${max} characters.`);
        out[f.id] = v.trim();
        break;
      }
      case "number": {
        const n = typeof v === "number" ? v : Number(v);
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw invalid(`“${f.label}” must be a number.`);
        out[f.id] = n;
        break;
      }
      case "date":
        if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
          throw invalid(`“${f.label}” must be a date.`);
        out[f.id] = v;
        break;
      case "select":
        if (typeof v !== "string" || !f.options?.includes(v)) throw invalid(`Choose one of the options for “${f.label}”.`);
        out[f.id] = v;
        break;
      case "checkbox":
        if (typeof v !== "boolean") throw invalid(`“${f.label}” must be ticked or not.`);
        out[f.id] = v;
        break;
    }
  }
  return out;
}

const withPeople = {
  requester: { select: { name: true } },
  actions: { include: { actor: { select: { name: true } } }, orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.WorkflowRequestInclude;
type RequestRow = Prisma.WorkflowRequestGetPayload<{ include: typeof withPeople }>;

async function toRequestDTO(actor: Actor, r: RequestRow, withActions = false, cache?: ResolveCache): Promise<WorkflowRequestDTO> {
  const steps = r.steps as WorkflowStep[];
  const labels = await stepLabels(steps);
  const fields = r.fields as WorkflowField[];
  const answers = r.answers as Record<string, Answer>;
  const first = fields.find((f) => answers[f.id] !== null && answers[f.id] !== "" && f.type !== "checkbox");
  const current =
    r.status === "PENDING"
      ? await resolveApprovers(steps[r.currentStep]!, { workspaceId: r.workspaceId, requesterId: r.requesterId }, cache)
      : null;
  const canDecide = !!current && actor.role !== "GUEST" && current.ids.includes(actor.userId);
  const note = current ? sourceNote(current.source, steps[r.currentStep]!) : undefined;
  return {
    id: r.id,
    ref: requestRef(r.number),
    templateName: r.templateName,
    requesterId: r.requesterId,
    requesterName: r.requester.name,
    status: r.status,
    currentStep: r.currentStep,
    steps: labels.map((label, i) => ({
      label,
      ...(i === r.currentStep && note ? { note } : {}),
      state:
        r.status === "APPROVED" || i < r.currentStep
          ? "done"
          : i === r.currentStep
            ? r.status === "PENDING"
              ? "current"
              : r.status === "REJECTED"
                ? "rejected"
                : "skipped"
            : r.status === "PENDING"
              ? "waiting"
              : "skipped",
    })),
    fields,
    answers,
    summary: first ? String(answers[first.id]).slice(0, 120) : "",
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    canDecide,
    canCancel: r.status === "PENDING" && r.requesterId === actor.userId,
    ...(withActions
      ? {
          actions: r.actions.map((a) => ({
            id: a.id,
            kind: a.kind,
            step: a.step,
            actorName: a.actor.name,
            comment: a.comment,
            createdAt: a.createdAt.toISOString(),
          })),
        }
      : {}),
  };
}

async function tell(
  userIds: string[],
  actor: Actor,
  r: Pick<WorkflowRequest, "id" | "number" | "templateName">,
  title: string,
  body: string,
) {
  for (const id of userIds) {
    if (id === actor.userId) continue;
    await notifyUser(id, {
      messageId: null,
      conversationId: null,
      threadId: null,
      kind: "workflow",
      title,
      body,
      url: `/w/${actor.workspaceSlug}/workflows?request=${r.id}`,
    });
  }
}

async function myName(actor: Actor) {
  return (await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }))?.name ?? "Someone";
}

export async function submitWorkflowRequest(actor: Actor, templateId: string, answersRaw: unknown): Promise<WorkflowRequestDTO> {
  if (actor.role === "GUEST") throw forbidden("Guests cannot send requests.");
  if (!z.string().uuid().safeParse(templateId).success) throw notFound("Workflow not found.");
  const t = await prisma.workflowTemplate.findFirst({ where: { id: templateId, workspaceId: actor.workspaceId, active: true } });
  if (!t) throw notFound("Workflow not found.");
  const fields = t.fields as WorkflowField[];
  const steps = t.steps as WorkflowStep[];
  const answers = validateAnswers(fields, answersRaw);
  const ctx = { workspaceId: actor.workspaceId, requesterId: actor.userId };
  const first = await approversFor(steps[0]!, ctx);
  if (!first.length) throw invalid(unresolvedStepMessage(steps[0]!, (await stepLabels([steps[0]!]))[0]!));

  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`requests:${actor.workspaceId}`}))`;
    const last = await tx.workflowRequest.aggregate({ where: { workspaceId: actor.workspaceId }, _max: { number: true } });
    const r = await tx.workflowRequest.create({
      data: {
        workspaceId: actor.workspaceId,
        number: (last._max.number ?? 1000) + 1,
        templateId: t.id,
        templateName: t.name,
        fields: t.fields as Prisma.InputJsonValue,
        steps: t.steps as Prisma.InputJsonValue,
        answers: answers as Prisma.InputJsonValue,
        requesterId: actor.userId,
        actions: { create: { actorId: actor.userId, kind: "SUBMITTED" } },
      },
      include: withPeople,
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "workflow.submitted",
      targetType: "workflow_request",
      targetId: r.id,
      meta: { ref: requestRef(r.number), template: t.name },
    });
    return r;
  });
  changed(actor.workspaceId);
  await tell(first, actor, row, `${await myName(actor)} sent ${t.name} ${requestRef(row.number)}`, "Waiting for your approval.");
  return toRequestDTO(actor, row, true);
}

async function loadRequest(actor: Actor, id: string): Promise<RequestRow> {
  if (!z.string().uuid().safeParse(id).success) throw notFound("Request not found.");
  const r = await prisma.workflowRequest.findFirst({ where: { id, workspaceId: actor.workspaceId }, include: withPeople });
  if (!r) throw notFound("Request not found.");
  return r;
}

/** Requester, people who acted on it, its current approvers, and workspace managers may open a request. */
async function canView(actor: Actor, r: RequestRow): Promise<boolean> {
  if (r.requesterId === actor.userId || can(actor, "workspace.manage")) return true;
  if (r.actions.some((a) => a.actorId === actor.userId)) return true;
  if (r.status !== "PENDING") return false;
  return eligible(actor.userId, actor.role, (r.steps as WorkflowStep[])[r.currentStep]!, {
    workspaceId: r.workspaceId,
    requesterId: r.requesterId,
  });
}

export async function getWorkflowRequest(actor: Actor, id: string): Promise<WorkflowRequestDTO> {
  const r = await loadRequest(actor, id);
  if (!(await canView(actor, r))) throw notFound("Request not found.");
  return toRequestDTO(actor, r, true);
}

const decisionInput = z.object({
  decision: z.enum(["approve", "reject"]),
  comment: z.string().trim().max(1000, "Comments can be at most 1000 characters.").default(""),
});

export async function decideWorkflowRequest(actor: Actor, id: string, input: unknown): Promise<WorkflowRequestDTO> {
  const parsed = decisionInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Approve or reject.");
  const { decision, comment } = parsed.data;
  const r = await loadRequest(actor, id);
  if (r.status !== "PENDING") throw conflict("This request has already been decided.");
  const steps = r.steps as WorkflowStep[];
  const ctx = { workspaceId: r.workspaceId, requesterId: r.requesterId };
  if (!(await eligible(actor.userId, actor.role, steps[r.currentStep]!, ctx))) {
    if (!(await canView(actor, r))) throw notFound("Request not found.");
    throw forbidden(
      r.requesterId === actor.userId
        ? "You cannot approve your own request; it waits for its approver."
        : "This step is waiting for someone else.",
    );
  }
  if (decision === "reject" && !comment) throw invalid("Say why you are rejecting it.");
  const last = r.currentStep === steps.length - 1;
  const status = decision === "reject" ? "REJECTED" : last ? "APPROVED" : "PENDING";
  const updated = await prisma.$transaction(async (tx) => {
    // Guards against two approvers deciding the same step at once.
    const res = await tx.workflowRequest.updateMany({
      where: { id, status: "PENDING", currentStep: r.currentStep },
      data: {
        status,
        currentStep: status === "PENDING" ? r.currentStep + 1 : r.currentStep,
        completedAt: status === "PENDING" ? null : new Date(),
      },
    });
    if (res.count === 0) throw conflict("Someone else just decided this step.");
    await tx.workflowAction.create({
      data: {
        requestId: id,
        step: r.currentStep,
        actorId: actor.userId,
        kind: decision === "approve" ? "APPROVED" : "REJECTED",
        comment,
      },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: decision === "approve" ? "workflow.approved" : "workflow.rejected",
      targetType: "workflow_request",
      targetId: id,
      meta: { ref: requestRef(r.number), step: r.currentStep, final: status !== "PENDING" },
    });
    return tx.workflowRequest.findUniqueOrThrow({ where: { id }, include: withPeople });
  });
  changed(actor.workspaceId);
  const who = await myName(actor);
  const ref = `${r.templateName} ${requestRef(r.number)}`;
  if (status === "PENDING") {
    await tell(
      await approversFor(steps[r.currentStep + 1]!, ctx),
      actor,
      r,
      `${r.requester.name} sent ${ref}`,
      `Approved by ${who}; waiting for your approval.`,
    );
    await tell(
      [r.requesterId],
      actor,
      r,
      `${ref}: step ${r.currentStep + 1} approved`,
      `${who} approved it. It moves to the next step.`,
    );
  } else {
    await tell(
      [r.requesterId],
      actor,
      r,
      status === "APPROVED" ? `${ref} was approved` : `${ref} was rejected`,
      comment ? `${who}: ${comment}` : `By ${who}.`,
    );
  }
  return toRequestDTO(actor, updated, true);
}

export async function commentWorkflowRequest(actor: Actor, id: string, comment: unknown): Promise<WorkflowRequestDTO> {
  const text = z
    .string()
    .trim()
    .min(1, "Write a comment.")
    .max(1000, "Comments can be at most 1000 characters.")
    .safeParse(comment);
  if (!text.success) throw invalid(text.error.issues[0]!.message);
  const r = await loadRequest(actor, id);
  if (!(await canView(actor, r))) throw notFound("Request not found.");
  await prisma.workflowAction.create({
    data: {
      requestId: id,
      step: r.status === "PENDING" ? r.currentStep : null,
      actorId: actor.userId,
      kind: "COMMENTED",
      comment: text.data,
    },
  });
  changed(actor.workspaceId);
  const others = [...new Set([r.requesterId, ...r.actions.map((a) => a.actorId)])];
  await tell(others, actor, r, `${await myName(actor)} commented on ${r.templateName} ${requestRef(r.number)}`, text.data);
  return getWorkflowRequest(actor, id);
}

export async function cancelWorkflowRequest(actor: Actor, id: string): Promise<WorkflowRequestDTO> {
  const r = await loadRequest(actor, id);
  if (r.requesterId !== actor.userId) throw notFound("Request not found.");
  if (r.status !== "PENDING") throw conflict("Only requests still waiting for approval can be cancelled.");
  await prisma.$transaction(async (tx) => {
    const res = await tx.workflowRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    if (res.count === 0) throw conflict("This request has already been decided.");
    await tx.workflowAction.create({ data: { requestId: id, actorId: actor.userId, kind: "CANCELLED" } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "workflow.cancelled",
      targetType: "workflow_request",
      targetId: id,
      meta: { ref: requestRef(r.number) },
    });
  });
  changed(actor.workspaceId);
  return getWorkflowRequest(actor, id);
}

/** "My processes": requests I sent. */
export async function myWorkflowRequests(actor: Actor): Promise<WorkflowRequestDTO[]> {
  const rows = await prisma.workflowRequest.findMany({
    where: { workspaceId: actor.workspaceId, requesterId: actor.userId },
    include: withPeople,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return Promise.all(rows.map((r) => toRequestDTO(actor, r)));
}

/** "My tasks": requests waiting for my decision, and (with `done`) ones I decided before. */
export async function myWorkflowTasks(actor: Actor, opts: { done?: boolean } = {}): Promise<WorkflowRequestDTO[]> {
  if (actor.role === "GUEST") return [];
  if (opts.done) {
    const rows = await prisma.workflowRequest.findMany({
      where: {
        workspaceId: actor.workspaceId,
        actions: { some: { actorId: actor.userId, kind: { in: ["APPROVED", "REJECTED"] } } },
      },
      include: withPeople,
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
    return Promise.all(rows.map((r) => toRequestDTO(actor, r)));
  }
  // Own requests too: the workspace's only Owner decides their own when nobody else can.
  const pending = await prisma.workflowRequest.findMany({
    where: { workspaceId: actor.workspaceId, status: "PENDING" },
    include: withPeople,
    orderBy: { createdAt: "asc" },
    take: 1000,
  });
  const cache: ResolveCache = new Map();
  const mine: RequestRow[] = [];
  for (const r of pending) {
    const step = (r.steps as WorkflowStep[])[r.currentStep]!;
    if (await eligible(actor.userId, actor.role, step, { workspaceId: r.workspaceId, requesterId: r.requesterId }, cache))
      mine.push(r);
  }
  return Promise.all(mine.map((r) => toRequestDTO(actor, r, false, cache)));
}
