import { type Prisma, prisma, type Role, type WorkflowRequest } from "@teamhub/db";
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

/** Who decides a step: a named person, anyone with a role (or higher), or a lead of one of the requester's teams. */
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
  steps: { label: string; state: "done" | "current" | "waiting" | "rejected" | "skipped" }[];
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
    if (s.kind === "role") return s.role === "OWNER" ? "Owner" : `${ROLE_LABEL[s.role]} or above`;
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
    description: "Annual, sick or casual leave. Your team lead approves, then HR (Admin).",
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
      { kind: "role", role: "ADMIN", name: "HR (Admin)" },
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
    steps: [{ kind: "role", role: "ADMIN", name: "IT (Admin)" }],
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
      { kind: "role", role: "ADMIN", name: "Finance (Admin)" },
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
        options: ["Fronter", "Verifier", "Validator", "Closer", "Team Lead"],
      },
      { id: "seats", label: "Number of seats", type: "number", required: true },
      { id: "start", label: "Needed by", type: "date", required: true },
      { id: "why", label: "Why are they needed?", type: "textarea", required: true },
    ],
    steps: [
      { kind: "team_lead", teamKind: "DEPARTMENT", name: "Head of department" },
      { kind: "role", role: "OWNER", name: "Owner" },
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

/** Whether a person may decide a step of someone's request (never their own). */
async function eligible(userId: string, role: Role, step: WorkflowStep, ctx: Ctx): Promise<boolean> {
  if (userId === ctx.requesterId || role === "GUEST") return false;
  if (step.kind === "person") return step.userId === userId;
  if (step.kind === "role") return ROLE_RANK[role] <= ROLE_RANK[step.role];
  const shared = await prisma.teamMember.count({
    where: {
      userId,
      isLead: true,
      team: {
        workspaceId: ctx.workspaceId,
        ...(step.teamKind ? { kind: step.teamKind } : {}),
        members: { some: { userId: ctx.requesterId } },
      },
    },
  });
  return shared > 0;
}

/** Everyone who may decide a step (for notifications). */
async function approversFor(step: WorkflowStep, ctx: Ctx): Promise<string[]> {
  const active = { workspaceId: ctx.workspaceId, status: "ACTIVE" as const, user: { isActive: true } };
  let ids: string[];
  if (step.kind === "person") ids = [step.userId];
  else if (step.kind === "role") {
    const roles = ROLES.filter((r) => r !== "GUEST" && ROLE_RANK[r] <= ROLE_RANK[step.role]);
    ids = (await prisma.workspaceMember.findMany({ where: { ...active, role: { in: roles } }, select: { userId: true } })).map(
      (m) => m.userId,
    );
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

async function toRequestDTO(actor: Actor, r: RequestRow, withActions = false): Promise<WorkflowRequestDTO> {
  const steps = r.steps as WorkflowStep[];
  const labels = await stepLabels(steps);
  const fields = r.fields as WorkflowField[];
  const answers = r.answers as Record<string, Answer>;
  const first = fields.find((f) => answers[f.id] !== null && answers[f.id] !== "" && f.type !== "checkbox");
  const canDecide =
    r.status === "PENDING" &&
    (await eligible(actor.userId, actor.role, steps[r.currentStep]!, { workspaceId: r.workspaceId, requesterId: r.requesterId }));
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
  if (!first.length)
    throw invalid("Nobody can approve the first step of this request for you. Ask an admin to check the workflow.");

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
      r.requesterId === actor.userId ? "You cannot approve your own request." : "This step is waiting for someone else.",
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
  const pending = await prisma.workflowRequest.findMany({
    where: { workspaceId: actor.workspaceId, status: "PENDING", requesterId: { not: actor.userId } },
    include: withPeople,
    orderBy: { createdAt: "asc" },
    take: 1000,
  });
  const mine: RequestRow[] = [];
  for (const r of pending) {
    if (
      await eligible(actor.userId, actor.role, (r.steps as WorkflowStep[])[r.currentStep]!, {
        workspaceId: r.workspaceId,
        requesterId: r.requesterId,
      })
    )
      mine.push(r);
  }
  return Promise.all(mine.map((r) => toRequestDTO(actor, r)));
}
