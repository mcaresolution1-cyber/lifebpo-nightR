import { type Lead, type LeadStatus, type Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "../audit";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { realtime } from "../events";
import { notifyUser } from "../notifications";
import { addDays, localDay, zonedInstant } from "../zoned";
import { businessDay, type CrmActor, crmSettings, isAdminRole, productLabel } from "./access";
import { postCrmCard } from "./chat";
import { blindIndex, decryptJson, encryptJson, randomHex12 } from "./crypto";
import {
  ageOn,
  applySecretPatch,
  emptyForm,
  emptySecrets,
  type LeadForm,
  leadFormSchema,
  type LeadSecrets,
  missingForSubmit,
  parseDate,
  type SecretField,
  answerText,
  type CarrierQuestion,
  secretPatchSchema,
  secretsSchema,
  secretValue,
  toCents,
  validRouting,
  validSsn,
} from "./form";
import { questionsOf } from "./carriers";
import {
  FINAL_STATUSES,
  LEAD_STATUS_LABEL,
  type LeadCommentDTO,
  type LeadDetailDTO,
  type LeadEventDTO,
  type LeadRights,
  type LeadSummaryDTO,
  type PacketItem,
  type Masks,
  OUTCOME_STATUSES,
  type SaveResult,
  type SecretOk,
} from "./types";

type Tx = Prisma.TransactionClient;

const leadInclude = {
  closer: { select: { id: true, name: true } },
  writer: { select: { id: true, name: true } },
  agency: { select: { id: true, name: true } },
  team: { select: { name: true } },
  carrier: { select: { name: true } },
  plan: { select: { name: true, carrier: { select: { name: true } } } },
  backupPlan: { select: { name: true, carrier: { select: { name: true } } } },
} satisfies Prisma.LeadInclude;

type ProductRef = { name: string; carrier: { name: string } } | null;
/** The carrier dropdown label of a lead's product (older leads without a product show just the carrier). */
const carrierLabel = (plan: ProductRef, carrier?: { name: string } | null) =>
  plan ? productLabel(plan.carrier.name, plan.name) : (carrier?.name ?? null);

type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadInclude }>;

const isFinal = (s: LeadStatus) => FINAL_STATUSES.includes(s);

// ── who can see and do what (the permission table, enforced here for every query and action) ──

/**
 * Leads this person may see at all, as a database filter. Writing agents see their assigned leads plus every closed
 * deal (read-only); with `ownWork`, only their assigned leads (for counts of their own work).
 */
export function leadScope(actor: CrmActor, opts: { ownWork?: boolean } = {}): Prisma.LeadWhereInput {
  const base = { workspaceId: actor.workspaceId };
  switch (actor.crm.role) {
    case "SUPER_ADMIN":
    case "ADMIN":
      return base;
    case "LEADER":
      return actor.crm.teamId
        ? { ...base, OR: [{ teamId: actor.crm.teamId }, { closerId: actor.userId }] }
        : { ...base, closerId: actor.userId };
    case "WRITER":
      // A partner agency's writers see only their own leads; its manager sees all of the agency's.
      if (actor.agencyId)
        return actor.agencyManager
          ? { ...base, agencyId: actor.agencyId }
          : { ...base, agencyId: actor.agencyId, writerId: actor.userId };
      return opts.ownWork
        ? { ...base, writerId: actor.userId }
        : { ...base, OR: [{ writerId: actor.userId }, { status: "DEAL_CLOSED" }] };
    case "CLOSER":
      return { ...base, closerId: actor.userId };
  }
}

type RightsLead = Pick<Lead, "closerId" | "writerId" | "teamId" | "status" | "submittedAt" | "returnedAt"> & {
  agencyId?: string | null;
};

/** What this person may do with one lead; null when they may not see it. */
export function leadRights(actor: CrmActor, lead: RightsLead): LeadRights | null {
  const role = actor.crm.role;
  const final = isFinal(lead.status);
  const submitted = !!lead.submittedAt;
  const returned = !!lead.returnedAt;
  const mineAsCloser = lead.closerId === actor.userId;
  const canSubmit = mineAsCloser && (!submitted || returned);
  const none: LeadRights = {
    view: "full",
    edit: false,
    submit: false,
    assign: false,
    outcome: false,
    returnToCloser: false,
    reopen: false,
    download: false,
    reveal: true,
    comment: true,
  };
  // Review actions: only on submitted, open leads that are not back with the closer.
  const reviewable = submitted && !final && !returned;
  // A lead goes back to its closer only once the writing agent has marked a status on it (not while Awaiting review).
  const canReturn = reviewable && lead.status !== "AWAITING_REVIEW";
  const manager = (download: boolean): LeadRights => ({
    ...none,
    edit: !final,
    submit: canSubmit && !final,
    assign: submitted && !final,
    outcome: reviewable,
    returnToCloser: canReturn,
    reopen: final && isAdminRole(role),
    download,
  });
  if (role === "SUPER_ADMIN" || role === "ADMIN") return manager(true);
  if (role === "LEADER") {
    if ((actor.crm.teamId && lead.teamId === actor.crm.teamId) || mineAsCloser) return manager(true);
    return null;
  }
  if (role === "WRITER" && actor.agencyId) {
    if (lead.agencyId !== actor.agencyId) return null;
    const share = !!actor.agencyManager && submitted && !final;
    if (lead.writerId === actor.userId)
      return { ...none, edit: !final, outcome: reviewable, returnToCloser: canReturn, assign: share };
    // The agency manager sees every lead of the agency and shares them out; the work stays with the writer.
    if (actor.agencyManager) return { ...none, assign: share };
    return null;
  }
  if (role === "WRITER") {
    if (lead.writerId === actor.userId) return { ...none, edit: !final, outcome: reviewable, returnToCloser: canReturn };
    // Every closed deal, read-only: details stay masked (no reveal, no DNC screenshot, no download); comments allowed.
    if (lead.status === "DEAL_CLOSED") return { ...none, reveal: false };
    return null;
  }
  // Closer: full record while drafting or after it is returned; otherwise the status only.
  if (!mineAsCloser) return null;
  if (canSubmit && !final) return { ...none, edit: true, submit: true };
  return { ...none, view: "summary", reveal: false, comment: false };
}

async function loadLead(actor: CrmActor, id: string, tx: Tx = prisma) {
  const lead = await tx.lead.findFirst({ where: { id, workspaceId: actor.workspaceId }, include: leadInclude });
  const rights = lead && leadRights(actor, lead);
  if (!lead || !rights) throw notFound("Lead not found.");
  return { lead, rights };
}

// ── shapes ──

function mask(v: string, kind: "last4" | "date" | "text"): string {
  if (!v) return "";
  if (kind === "text") return "Hidden";
  if (kind === "date") return "••/••/••••";
  return `•••• ${v.slice(-4)}`;
}

function masksOf(sec: LeadSecrets): Masks {
  return {
    ssn: mask(sec.ssn, "last4"),
    dob: mask(sec.dob, "date"),
    medical: mask(sec.medical, "text"),
    routing: mask(sec.routing, "last4"),
    account: mask(sec.account, "last4"),
    beneficiaryDob0: mask(sec.beneficiaryDobs[0] ?? "", "date"),
    beneficiaryDob1: mask(sec.beneficiaryDobs[1] ?? "", "date"),
  };
}

function secretOkOf(sec: LeadSecrets): SecretOk {
  return {
    ssn: validSsn(sec.ssn),
    dob: !!parseDate(sec.dob),
    medical: !!sec.medical.trim(),
    routing: validRouting(sec.routing),
    account: /^\d{4,17}$/.test(sec.account),
    beneficiaryDob0: !!parseDate(sec.beneficiaryDobs[0] ?? ""),
    beneficiaryDob1: !!parseDate(sec.beneficiaryDobs[1] ?? ""),
  };
}

function readSecrets(lead: Pick<Lead, "secrets">): LeadSecrets {
  return lead.secrets ? secretsSchema.parse(decryptJson(lead.secrets)) : emptySecrets();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const answerMap = (sec: LeadSecrets) => Object.fromEntries(Object.entries(sec.answers).map(([k, v]) => [k, v.answer]));

/**
 * The primary carrier's questions with this lead's answers, in order, followed by answered questions that an admin
 * has since removed (so nothing answered disappears). `reveal` false hides the answers themselves.
 */
export async function packetOf(planId: string | null, sec: LeadSecrets, reveal: boolean): Promise<PacketItem[]> {
  const questions: CarrierQuestion[] = planId ? await questionsOf(planId) : [];
  const answered = Object.keys(sec.answers).filter((k) => UUID.test(k));
  const stillThere = new Set(
    answered.length
      ? (await prisma.crmQuestion.findMany({ where: { id: { in: answered } }, select: { id: true } })).map((q) => q.id)
      : [],
  );
  const show = (v: string | undefined, q: Pick<CarrierQuestion, "kind">) => (reveal ? answerText(q, v ?? "") : null);
  return [
    ...questions.map((q) => ({
      id: q.id,
      label: q.label,
      kind: q.kind,
      required: q.required,
      answer: show(sec.answers[q.id]?.answer, q),
      removed: false,
    })),
    ...answered
      .filter((id) => !stillThere.has(id) && sec.answers[id]!.answer.trim())
      .map((id) => ({
        id,
        label: sec.answers[id]!.label,
        kind: "TEXT" as const,
        required: false,
        answer: show(sec.answers[id]!.answer, { kind: "TEXT" }),
        removed: true,
      })),
  ];
}

function readForm(lead: Pick<Lead, "details">): LeadForm {
  const parsed = leadFormSchema.safeParse(lead.details);
  return parsed.success ? parsed.data : emptyForm();
}

function toSummary(l: LeadRow, limited: boolean): LeadSummaryDTO {
  return {
    id: l.id,
    status: l.status,
    clientName: l.clientName,
    closer: { id: l.closer.id, name: l.closer.name },
    writer: l.writer ? { id: l.writer.id, name: l.writer.name } : null,
    agency: l.agency ? { id: l.agency.id, name: l.agency.name } : null,
    teamName: l.team?.name ?? null,
    carrier: limited ? null : carrierLabel(l.plan, l.carrier),
    plan: limited ? null : (l.plan?.name ?? null),
    backupCarrier: limited ? null : carrierLabel(l.backupPlan),
    monthlyPremiumCents: limited ? null : l.monthlyPremiumCents,
    faceAmountCents: limited ? null : l.faceAmountCents,
    followUpAt: limited ? null : (l.followUpAt?.toISOString() ?? null),
    returned: !!l.returnedAt,
    submittedAt: l.submittedAt?.toISOString() ?? null,
    assignedAt: l.assignedAt?.toISOString() ?? null,
    closedAt: l.closedAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    limited,
  };
}

const EDITING_TTL_MS = 40_000;

export async function getLead(actor: CrmActor, id: string, now = new Date()): Promise<LeadDetailDTO> {
  const { lead, rights } = await loadLead(actor, id);
  const limited = rights.view === "summary";
  const base = toSummary(lead, limited);
  if (limited) {
    return {
      ...base,
      version: lead.version,
      rights,
      returnReason: null,
      form: null,
      masks: null,
      secretOk: null,
      age: null,
      dnc: null,
      editing: null,
      answers: null,
      packet: null,
      events: [],
      comments: [],
    };
  }
  const settings = await crmSettings(actor.workspaceId);
  const sec = readSecrets(lead);
  const [events, comments, editor, packet] = await Promise.all([
    prisma.leadEvent.findMany({
      where: { leadId: id },
      include: { actor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.leadComment.findMany({
      where: { leadId: id },
      include: { author: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
      take: 500,
    }),
    lead.editingById &&
    lead.editingById !== actor.userId &&
    lead.editingAt &&
    now.getTime() - lead.editingAt.getTime() < EDITING_TTL_MS
      ? prisma.user.findUnique({ where: { id: lead.editingById }, select: { id: true, name: true } })
      : null,
    packetOf(lead.planId, sec, rights.reveal),
  ]);
  return {
    ...base,
    version: lead.version,
    rights,
    returnReason: lead.returnReason,
    form: readForm(lead),
    masks: masksOf(sec),
    secretOk: secretOkOf(sec),
    age: ageOn(sec.dob, businessDay(settings, now)),
    dnc: lead.dncKey ? { type: lead.dncType ?? "", size: lead.dncSize ?? 0 } : null,
    editing: editor,
    answers: rights.reveal ? answerMap(sec) : null,
    packet,
    events: events.map((e): LeadEventDTO => ({
      id: e.id,
      kind: e.kind,
      actor: e.actor,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      note: e.note,
      createdAt: e.createdAt.toISOString(),
    })),
    comments: comments.map((c): LeadCommentDTO => ({
      id: c.id,
      author: c.author,
      body: c.body,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

// ── lists ──

const listInput = z.object({
  q: z.string().max(80).optional(),
  status: z.string().max(40).optional(),
  closerId: z.string().max(64).optional(),
  writerId: z.string().max(64).optional(),
  from: z.string().max(10).optional(),
  to: z.string().max(10).optional(),
  view: z.enum(["all", "closed", "queue", "mine", "pool"]).default("all"),
  /** A partner agency's leads ("none": the company's own writers). */
  agencyId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.string().max(64).optional(),
});

export async function listLeads(actor: CrmActor, input: unknown) {
  const parsed = listInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid filters.");
  const f = parsed.data;
  const settings = await crmSettings(actor.workspaceId);
  const and: Prisma.LeadWhereInput[] = [leadScope(actor)];
  if (f.view === "closed") and.push({ status: "DEAL_CLOSED" });
  else if (f.view === "queue")
    and.push({ writerId: actor.userId, status: { notIn: ["NOT_INTERESTED", "DEAL_CLOSED"] }, returnedAt: null });
  else if (f.view === "mine") and.push({ closerId: actor.userId });
  // An agency's queue: its open leads no writer has yet.
  else if (f.view === "pool")
    and.push({ agencyId: actor.agencyId ?? "-", writerId: null, status: { notIn: ["NOT_INTERESTED", "DEAL_CLOSED"] } });
  else and.push({ status: { not: "DEAL_CLOSED" } }); // closed deals appear only in the Closed Deals tab
  if (f.status && (Object.keys(LEAD_STATUS_LABEL) as string[]).includes(f.status)) and.push({ status: f.status as LeadStatus });
  if (f.status === "RETURNED") and.push({ returnedAt: { not: null } });
  if (f.closerId) and.push({ closerId: f.closerId });
  if (f.writerId) and.push({ writerId: f.writerId === "none" ? null : f.writerId });
  if (f.agencyId) and.push({ agencyId: f.agencyId === "none" ? null : f.agencyId });
  const fromDay = f.from && parseDate(f.from);
  const toDay = f.to && parseDate(f.to);
  const tzStart = (day: string) => zonedInstant(settings.timeZone, day, settings.dayStartMinute);
  if (fromDay) and.push({ createdAt: { gte: tzStart(fromDay) } });
  if (toDay) and.push({ createdAt: { lt: tzStart(addDays(toDay, 1)) } });
  const q = f.q?.trim();
  if (q) {
    and.push({
      OR: [
        { id: { contains: q.toUpperCase() } },
        { clientName: { contains: q, mode: "insensitive" } },
        { carrier: { name: { contains: q, mode: "insensitive" } } },
        { plan: { name: { contains: q, mode: "insensitive" } } },
        { backupPlan: { name: { contains: q, mode: "insensitive" } } },
      ],
    });
  }
  const rows = await prisma.lead.findMany({
    where: { AND: and },
    include: leadInclude,
    orderBy:
      f.view === "queue"
        ? [{ followUpAt: { sort: "asc", nulls: "last" } }, { assignedAt: "asc" }]
        : f.view === "closed"
          ? [{ closedAt: "desc" }]
          : [{ updatedAt: "desc" }],
    take: f.limit + 1,
    ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
  });
  const more = rows.length > f.limit;
  const page = rows.slice(0, f.limit);
  return {
    leads: page.map((l) => toSummary(l, leadRights(actor, l)?.view === "summary")),
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}

export async function crmOverview(actor: CrmActor, now = new Date()) {
  // The overview counts each person's own work; writers find all closed deals under Closed Deals.
  const scope = leadScope(actor, { ownWork: true });
  const settings = await crmSettings(actor.workspaceId);
  const today = businessDay(settings, now);
  const [all, ready, verified, followUps, unassigned, latest, activeClosers] = await Promise.all([
    prisma.lead.count({ where: { AND: [scope, { status: { not: "DRAFT" } }] } }),
    prisma.lead.count({ where: { AND: [scope, { status: "AWAITING_REVIEW", returnedAt: null }] } }),
    prisma.lead.count({ where: { AND: [scope, { status: "VERIFIED" }] } }),
    prisma.lead.count({ where: { AND: [scope, { status: { in: ["CALL_AGAIN", "SCHEDULED_CALL", "CALLBACK"] } }] } }),
    prisma.lead.count({ where: { AND: [scope, { status: "AWAITING_REVIEW", writerId: null, returnedAt: null }] } }),
    prisma.lead.findMany({
      where: { AND: [scope, { status: { not: "DRAFT" } }] },
      include: leadInclude,
      orderBy: { submittedAt: { sort: "desc", nulls: "last" } },
      take: 10,
    }),
    // Closers who saved or submitted something in the last 15 minutes.
    prisma.lead.findMany({
      where: { AND: [scope, { updatedAt: { gte: new Date(now.getTime() - 15 * 60_000) } }] },
      select: { closerId: true },
      distinct: ["closerId"],
    }),
  ]);
  return {
    today,
    cards: { all, ready, verified, followUps },
    live: { activeClosers: activeClosers.length, unassigned },
    latest: latest.map((l) => toSummary(l, leadRights(actor, l)?.view === "summary")),
  };
}

// ── create, autosave, submit ──

async function newLeadId(timeZone: string, now: Date): Promise<string> {
  const day = localDay(timeZone, now).replace(/-/g, "");
  return `FE-${day}-${randomHex12().toUpperCase()}`;
}

/** Opens a new application: the Lead ID is created now. An untouched draft of mine is reused. */
export async function createLead(actor: CrmActor, now = new Date()): Promise<{ id: string }> {
  if (actor.crm.role === "WRITER") throw forbidden("Writing agents cannot create applications.");
  const untouched = await prisma.lead.findFirst({
    where: {
      workspaceId: actor.workspaceId,
      closerId: actor.userId,
      status: "DRAFT",
      version: 1,
      createdAt: { gte: new Date(now.getTime() - 86_400_000) },
    },
  });
  if (untouched) return { id: untouched.id };
  const settings = await crmSettings(actor.workspaceId);
  for (let i = 0; i < 3; i++) {
    const id = await newLeadId(settings.timeZone, now);
    try {
      await prisma.$transaction(async (tx) => {
        await tx.lead.create({
          data: {
            id,
            workspaceId: actor.workspaceId,
            closerId: actor.userId,
            teamId: actor.crm.teamId,
            details: emptyForm() as unknown as Prisma.InputJsonValue,
            editingById: actor.userId,
            editingAt: now,
          },
        });
        await tx.leadEvent.create({ data: { leadId: id, actorId: actor.userId, kind: "created", toStatus: "DRAFT" } });
      });
      return { id };
    } catch (e) {
      if (i === 2) throw e;
    }
  }
  throw new Error("unreachable");
}

const saveInput = z.object({
  version: z.number().int().min(1),
  form: z.unknown(),
  secrets: z.unknown().optional(),
  /** Changed answers to carrier questions, by question id ("" clears one). */
  answers: z
    .record(z.string().max(64), z.string().max(2000))
    .refine((a) => Object.keys(a).length <= 200, "Too many answers.")
    .optional(),
});

function changedFields(a: LeadForm, b: LeadForm, patch: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (x: unknown, y: unknown, path: string) => {
    if (x && typeof x === "object" && y && typeof y === "object") {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) walk((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
    } else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(path);
  };
  walk(a, b, "");
  return [...out, ...Object.keys(patch)];
}

/**
 * Autosave. `version` must be the one the editor loaded (or got back from its last save); otherwise someone else
 * changed the lead and the save is refused (CONFLICT) so nothing is overwritten silently.
 */
const SSN_TAKEN = "This SSN is already in the CRM. Duplicate applications are not allowed.";
const PHONE_TAKEN = "This phone number is already in the CRM. Duplicate applications are not allowed.";

/** US phone digits for matching: "+1 (555) 010-2030" and "555-010-2030" are the same number. */
const phoneKey = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};

/** The Lead ID of another application (in this workspace) that already has this SSN or phone, if any. */
async function leadWith(
  workspaceId: string,
  key: { ssnIndex: string } | { phoneIndex: string },
  exceptId: string,
): Promise<string | null> {
  const other = await prisma.lead.findFirst({
    where: { workspaceId, ...key, id: { not: exceptId } },
    select: { id: true },
  });
  return other?.id ?? null;
}

export async function saveLead(actor: CrmActor, id: string, input: unknown, now = new Date()): Promise<SaveResult> {
  const parsed = saveInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid save.");
  const form = leadFormSchema.safeParse(parsed.data.form);
  if (!form.success) throw invalid(form.error.issues[0]?.message ?? "Invalid form.");
  const patch = secretPatchSchema.safeParse(parsed.data.secrets ?? {});
  if (!patch.success) throw invalid("Invalid secure field.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.edit) throw forbidden("This application is locked.");
  if (lead.version !== parsed.data.version) throw conflict(await conflictMessage(lead));

  const f = form.data;
  const sec = applySecretPatch(readSecrets(lead), patch.data);
  // Primary and backup carriers are products of this workspace's carriers; ignore stale ids. The primary sets the
  // carrier; the backup is recorded only.
  const product = (planId: string) =>
    planId ? prisma.crmPlan.findFirst({ where: { id: planId, carrier: { workspaceId: actor.workspaceId } } }) : null;
  const [plan, backup] = await Promise.all([product(f.plan.planId), product(f.plan.backupPlanId)]);
  const carrier = plan ? { id: plan.carrierId } : null;
  f.plan.carrierId = plan?.carrierId ?? "";
  if (!plan) f.plan.planId = "";
  if (!backup) f.plan.backupPlanId = "";
  f.beneficiaries = f.beneficiaries.slice(0, 2);
  sec.beneficiaryDobs = sec.beneficiaryDobs.slice(0, f.beneficiaries.length);

  // One application per phone number, the same way as SSN below: a number already on another lead is not stored.
  let phoneIndex = blindIndex("phone", phoneKey(f.customer.phone));
  let phoneTaken: string | null = null;
  if (phoneIndex && phoneIndex !== lead.phoneIndex) {
    phoneTaken = await leadWith(actor.workspaceId, { phoneIndex }, id);
    if (phoneTaken) {
      f.customer.phone = readForm(lead).customer.phone;
      phoneIndex = lead.phoneIndex;
    }
  }
  let ssnIndex = blindIndex("ssn", sec.ssn);
  // One application per SSN: a SSN already on another lead (any closer, any status) is not stored here.
  let ssnTaken: string | null = null;
  if (ssnIndex && ssnIndex !== lead.ssnIndex) {
    ssnTaken = await leadWith(actor.workspaceId, { ssnIndex }, id);
    if (ssnTaken) {
      sec.ssn = readSecrets(lead).ssn;
      ssnIndex = lead.ssnIndex;
    }
  }
  const fields = changedFields(readForm(lead), f, patch.data).filter((k) => !(ssnTaken && k === "ssn"));
  // Carrier question answers: only questions of this workspace's carriers; stored encrypted with the other secure
  // fields, with the question text. Only the fact that answers changed is logged, never the answers.
  const answerPatch = parsed.data.answers ?? {};
  const answerIds = Object.keys(answerPatch).filter((k) => UUID.test(k));
  if (answerIds.length) {
    const qs = await prisma.crmQuestion.findMany({
      where: { id: { in: answerIds }, plan: { carrier: { workspaceId: actor.workspaceId } } },
      select: { id: true, label: true },
    });
    let changed = false;
    for (const q of qs) {
      const v = answerPatch[q.id]!.trim();
      if ((sec.answers[q.id]?.answer ?? "") === v) continue;
      changed = true;
      if (v) sec.answers[q.id] = { label: q.label, answer: v };
      else delete sec.answers[q.id];
    }
    if (changed) fields.push("carrierQuestions");
  }
  const settings = await crmSettings(actor.workspaceId);

  const updated = await prisma
    .$transaction(async (tx) => {
      const res = await tx.lead.updateMany({
        where: { id, version: parsed.data.version },
        data: {
          version: { increment: 1 },
          clientName: f.customer.fullName.trim().slice(0, 120),
          details: f as unknown as Prisma.InputJsonValue,
          secrets: encryptJson(sec),
          ssnLast4: sec.ssn ? sec.ssn.slice(-4) : null,
          phoneLast4: f.customer.phone.replace(/\D/g, "").slice(-4) || null,
          routingLast4: sec.routing ? sec.routing.slice(-4) : null,
          accountLast4: sec.account ? sec.account.slice(-4) : null,
          phoneIndex,
          ssnIndex,
          carrierId: carrier?.id ?? null,
          planId: plan?.id ?? null,
          backupPlanId: backup?.id ?? null,
          faceAmountCents: toCents(f.plan.faceAmount),
          monthlyPremiumCents: toCents(f.plan.monthlyPremium),
          editingById: actor.userId,
          editingAt: now,
        },
      });
      if (res.count !== 1) throw conflict("Someone else just saved this application. Reload to see their changes.");
      if (fields.length) {
        await tx.leadEvent.create({
          data: { leadId: id, actorId: actor.userId, kind: "edited", meta: { fields: fields.slice(0, 60) } },
        });
      }
      return tx.lead.findUniqueOrThrow({ where: { id }, select: { version: true } });
    })
    .catch((e: unknown) => {
      // Two applications saving the same SSN at the same moment: the database keeps only the first.
      const err = e as { code?: string; meta?: unknown };
      if (err.code === "P2002") throw invalid(JSON.stringify(err.meta ?? "").includes("phone") ? PHONE_TAKEN : SSN_TAKEN);
      throw e;
    });

  if (fields.length) publishLeadChange(actor.workspaceId, lead);
  return {
    version: updated.version,
    masks: masksOf(sec),
    secretOk: secretOkOf(sec),
    age: ageOn(sec.dob, businessDay(settings, now)),
    duplicate: { phone: phoneTaken, ssn: ssnTaken },
  };
}

async function conflictMessage(lead: Pick<Lead, "editingById" | "editingAt">) {
  const who =
    lead.editingById && lead.editingAt && Date.now() - lead.editingAt.getTime() < EDITING_TTL_MS
      ? await prisma.user.findUnique({ where: { id: lead.editingById }, select: { name: true } })
      : null;
  return who
    ? `${who.name} changed this application. Reload to see their changes before editing.`
    : "This application was changed by someone else. Reload to see the changes before editing.";
}

/** Heartbeat while the form is open: tells the next person who opens it that someone is editing. */
export async function markEditing(actor: CrmActor, id: string, on: boolean, now = new Date()) {
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.edit) return { editing: null };
  const other =
    lead.editingById &&
    lead.editingById !== actor.userId &&
    lead.editingAt &&
    now.getTime() - lead.editingAt.getTime() < EDITING_TTL_MS;
  if (on && !other)
    await prisma.lead.update({ where: { id }, data: { editingById: actor.userId, editingAt: now }, select: { id: true } });
  if (!on && lead.editingById === actor.userId)
    await prisma.lead.update({ where: { id }, data: { editingById: null, editingAt: null }, select: { id: true } });
  if (other) {
    const u = await prisma.user.findUnique({ where: { id: lead.editingById! }, select: { id: true, name: true } });
    return { editing: u };
  }
  return { editing: null };
}

/** Status changes go through here: version check, audit event, realtime. */
async function transition(
  actor: CrmActor,
  lead: LeadRow,
  version: number | undefined,
  data: Prisma.LeadUpdateManyMutationInput & { writerId?: string | null; agencyId?: string | null },
  event: { kind: string; toStatus?: LeadStatus; note?: string | null; meta?: Prisma.InputJsonValue },
) {
  await prisma.$transaction(async (tx) => {
    const res = await tx.lead.updateMany({
      where: { id: lead.id, ...(version ? { version } : { version: lead.version }) },
      data: { ...data, version: { increment: 1 } },
    });
    if (res.count !== 1) throw conflict("This application was changed by someone else. Reload and try again.");
    await tx.leadEvent.create({
      data: {
        leadId: lead.id,
        actorId: actor.userId,
        kind: event.kind,
        fromStatus: event.toStatus ? lead.status : null,
        toStatus: event.toStatus ?? null,
        note: event.note ?? null,
        meta: event.meta,
      },
    });
  });
  publishLeadChange(actor.workspaceId, {
    ...lead,
    writerId: data.writerId !== undefined ? data.writerId : lead.writerId,
    agencyId: data.agencyId !== undefined ? data.agencyId : lead.agencyId,
    // Closing or reopening a deal changes what every writing agent sees.
    status: data.status === "DEAL_CLOSED" || lead.status === "DEAL_CLOSED" ? "DEAL_CLOSED" : lead.status,
  });
}

const followUpInput = z.string().datetime({ offset: true });

function followUp(at: unknown, now: Date): Date {
  const parsed = followUpInput.safeParse(at);
  if (!parsed.success) throw invalid("Choose the follow-up date and time.");
  const d = new Date(parsed.data);
  if (d.getTime() < now.getTime() - 60_000) throw invalid("Choose a follow-up time in the future.");
  if (d.getTime() > now.getTime() + 366 * 86_400_000) throw invalid("Choose a follow-up time within a year.");
  return d;
}

export async function submitLead(actor: CrmActor, id: string, input: unknown, now = new Date()) {
  const v = z.object({ version: z.number().int().min(1), writerId: z.string().min(1).max(64).optional() }).safeParse(input);
  if (!v.success) throw invalid("Invalid request.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.submit) throw forbidden("This application cannot be submitted now.");
  const sec = readSecrets(lead);
  const questions = lead.planId ? await questionsOf(lead.planId) : [];
  const missing = missingForSubmit(readForm(lead), sec, !!lead.dncKey, {}, { questions, answers: answerMap(sec) });
  if (lead.ssnIndex && (await leadWith(actor.workspaceId, { ssnIndex: lead.ssnIndex }, id))) throw invalid(SSN_TAKEN);
  if (lead.phoneIndex && (await leadWith(actor.workspaceId, { phoneIndex: lead.phoneIndex }, id))) throw invalid(PHONE_TAKEN);
  if (missing.length) {
    const e = invalid(`Complete the required fields: ${missing.map((m) => m.label).join(", ")}.`);
    throw Object.assign(e, { missing });
  }
  const resubmit = !!lead.returnedAt;
  // A closer chooses the writing agent (the company's or a partner agency's) as they submit; a resubmitted
  // application goes back to the writing agent who returned it. Leaders and admins may also assign later.
  const writer = v.data.writerId ? await activeWriter(actor.workspaceId, v.data.writerId) : null;
  if (!writer && !resubmit && actor.crm.role === "CLOSER") throw invalid("Choose the writing agent for this application.");
  const assign = writer && writer.userId !== lead.writerId;
  await transition(
    actor,
    lead,
    v.data.version,
    {
      ...(assign ? { writerId: writer.userId, agencyId: writer.agencyId, assignedAt: now } : {}),
      status: "AWAITING_REVIEW",
      returnedAt: null,
      returnReason: null,
      followUpAt: null,
      submittedAt: lead.submittedAt ?? now,
      editingById: null,
      editingAt: null,
    },
    {
      kind: resubmit ? "resubmitted" : "submitted",
      toStatus: "AWAITING_REVIEW",
      ...(assign ? { note: `Assigned to ${writer.name}${writer.agencyName ? ` (${writer.agencyName})` : ""}` } : {}),
      ...(assign ? { meta: { writerId: writer.userId, agencyId: writer.agencyId } } : {}),
    },
  );
  await clearFollowUpReminders(lead);
  const slug = actor.workspaceSlug;
  if (assign && writer.userId !== actor.userId) {
    await notifyCrm(
      writer.userId,
      slug,
      lead.id,
      "New application assigned to you",
      `${lead.id} from ${lead.closer.name} is in your queue.`,
    );
  } else if (resubmit && lead.writerId) {
    await notifyCrm(
      lead.writerId,
      slug,
      lead.id,
      "Application corrected",
      `${lead.id} was fixed by the closer and is back in your queue.`,
    );
  }
  if (!resubmit) {
    const fresh = await prisma.lead.findUniqueOrThrow({ where: { id }, include: leadInclude });
    await postCrmCard(actor.workspaceId, slug, "submitted", fresh).catch((e) =>
      console.error("[crm] card failed:", e instanceof Error ? e.message : e),
    );
  }
  return { id: lead.id };
}

/** The closer's "Call Back" button: keeps the partial application as Callback with a time to call. */
export async function callbackLead(actor: CrmActor, id: string, input: unknown, now = new Date()) {
  const p = z.object({ version: z.number().int().min(1), at: z.string() }).safeParse(input);
  if (!p.success) throw invalid("Choose the callback date and time.");
  const at = followUp(p.data.at, now);
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.edit || lead.submittedAt || isFinal(lead.status))
    throw forbidden("Only an unsubmitted application can be set for a callback.");
  await transition(
    actor,
    lead,
    p.data.version,
    { status: "CALLBACK", followUpAt: at },
    { kind: "status", toStatus: "CALLBACK", meta: { followUpAt: at.toISOString() } },
  );
  await setFollowUpReminder(actor.workspaceId, lead.closerId, lead.id, "Callback", at);
}

/**
 * Gives a submitted lead to a writing agent, to a partner agency's queue (no writer yet), or takes it back.
 * The company's reviewers assign to anyone; an agency manager only within the agency (or back to its queue).
 */
export async function assignWriter(actor: CrmActor, id: string, input: unknown) {
  const p = z
    .object({ writerId: z.string().min(1).max(64).nullable().optional(), agencyId: z.string().uuid().nullable().optional() })
    .safeParse(input);
  if (!p.success) throw invalid("Choose a writing agent.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.assign) throw forbidden();
  const writerId = p.data.writerId ?? null;
  let agencyId: string | null = actor.agencyId ? actor.agencyId : (p.data.agencyId ?? null);
  if (writerId) {
    const writerAgency = (await activeWriter(actor.workspaceId, writerId)).agencyId;
    if (actor.agencyId && writerAgency !== actor.agencyId) throw forbidden("Choose a writing agent of your agency.");
    if (!actor.agencyId && p.data.agencyId !== undefined && p.data.agencyId !== writerAgency)
      throw invalid("That writing agent is not with that agency.");
    agencyId = writerAgency;
  }
  const agency = agencyId
    ? await prisma.agency.findFirst({ where: { id: agencyId, workspaceId: actor.workspaceId, active: true } })
    : null;
  if (agencyId && !agency) throw invalid("Choose an active agency.");
  if (writerId === lead.writerId && agencyId === lead.agencyId) return;
  const writerName = writerId ? (await prisma.user.findUnique({ where: { id: writerId }, select: { name: true } }))?.name : null;
  const note = writerName
    ? `Assigned to ${writerName}${agency ? ` (${agency.name})` : ""}`
    : agency
      ? `Sent to ${agency.name}`
      : "Unassigned";
  await transition(
    actor,
    lead,
    undefined,
    { writerId, agencyId, assignedAt: writerId || agencyId ? new Date() : null },
    { kind: lead.writerId || lead.agencyId ? "reassigned" : "assigned", note, meta: { writerId, agencyId } },
  );
  if (writerId && writerId !== actor.userId) {
    await notifyCrm(writerId, actor.workspaceSlug, lead.id, "New lead assigned to you", `${lead.id} is in your queue.`);
  } else if (!writerId && agency) {
    const managers = await agencyManagerIds(actor.workspaceId, agency.id);
    for (const m of managers.filter((x) => x !== actor.userId))
      await notifyCrm(m, actor.workspaceSlug, lead.id, `New lead for ${agency.name}`, `${lead.id} is waiting to be shared out.`);
  }
}

/** An active writing agent (the company's or an active partner agency's), with the agency they belong to. */
async function activeWriter(workspaceId: string, userId: string) {
  const w = await prisma.crmMember.findFirst({
    where: { workspaceId, userId, role: "WRITER", status: "ACTIVE" },
    include: {
      user: {
        select: {
          name: true,
          memberships: {
            where: { workspaceId, status: "ACTIVE" },
            select: { agencyId: true, agency: { select: { name: true, active: true } } },
          },
        },
      },
    },
  });
  const m = w?.user.memberships[0];
  if (!w || !m || (m.agency && !m.agency.active)) throw invalid("Choose an active writing agent.");
  return { userId, name: w.user.name, agencyId: m.agencyId, agencyName: m.agency?.name ?? null };
}

/** Active managers of a partner agency who can use the CRM. */
async function agencyManagerIds(workspaceId: string, agencyId: string): Promise<string[]> {
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId, agencyId, agencyManager: true, status: "ACTIVE" },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

/** The company's side of a lead worked by a partner agency: its closer and the leaders of its team. */
async function companySide(workspaceId: string, lead: Pick<Lead, "closerId" | "teamId">): Promise<string[]> {
  const leaders = lead.teamId
    ? await prisma.crmMember.findMany({
        where: { workspaceId, role: "LEADER", status: "ACTIVE", teamId: lead.teamId },
        select: { userId: true },
      })
    : [];
  return [...new Set([lead.closerId, ...leaders.map((l) => l.userId)])];
}

export async function recordOutcome(actor: CrmActor, id: string, input: unknown, now = new Date()) {
  const p = z
    .object({
      status: z.enum(OUTCOME_STATUSES),
      at: z.string().optional(),
      note: z.string().trim().max(1000).optional(),
      version: z.number().int().optional(),
    })
    .safeParse(input);
  if (!p.success) throw invalid("Choose an outcome.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.outcome) throw forbidden("You cannot record an outcome on this lead now.");
  const status = p.data.status;
  const needsTime = status === "CALL_AGAIN" || status === "SCHEDULED_CALL";
  const at = needsTime ? followUp(p.data.at, now) : null;
  const settings = await crmSettings(actor.workspaceId);
  const closing = status === "DEAL_CLOSED";
  const firstClose = closing && !lead.closedAt;
  const closedAt = closing ? (lead.closedAt ?? now) : undefined;
  await transition(
    actor,
    lead,
    p.data.version,
    {
      status,
      followUpAt: at,
      outcomeAt: now,
      ...(closing ? { closedAt, creditDay: new Date(`${businessDay(settings, closedAt!)}T00:00:00Z`) } : {}),
    },
    { kind: "outcome", toStatus: status, note: p.data.note || null, meta: at ? { followUpAt: at.toISOString() } : undefined },
  );
  await clearFollowUpReminders(lead);
  if (at) await setFollowUpReminder(actor.workspaceId, lead.writerId ?? actor.userId, lead.id, LEAD_STATUS_LABEL[status], at);
  // Every status a writing agent marks is reported to the closer as it happens (a partner agency's work also to
  // the closer's team leaders). Deal Closed has its own message below.
  if (!actor.agencyId && !closing && lead.closerId !== actor.userId) {
    const when = at ? ` (follow-up ${at.toISOString().slice(0, 16).replace("T", " ")} UTC)` : "";
    await notifyCrm(
      lead.closerId,
      actor.workspaceSlug,
      lead.id,
      `${LEAD_STATUS_LABEL[status]}: ${lead.id}`,
      `${(await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }))?.name ?? "The writing agent"} marked it ${LEAD_STATUS_LABEL[status]}${when}${p.data.note ? ` — ${p.data.note.slice(0, 140)}` : ""}`,
    );
  }
  if (actor.agencyId && lead.agency) {
    const who = closing
      ? (await companySide(actor.workspaceId, lead)).filter((u) => u !== lead.closerId)
      : await companySide(actor.workspaceId, lead);
    const when = at ? ` (follow-up ${at.toISOString().slice(0, 16).replace("T", " ")} UTC)` : "";
    for (const u of who)
      await notifyCrm(
        u,
        actor.workspaceSlug,
        lead.id,
        `${lead.agency.name}: ${LEAD_STATUS_LABEL[status]}`,
        `${lead.id}${when}${p.data.note ? ` — ${p.data.note.slice(0, 140)}` : ""}`,
      );
  }
  if (closing) {
    if (lead.closerId !== actor.userId) {
      await notifyCrm(lead.closerId, actor.workspaceSlug, lead.id, "Deal closed 🎉", `${lead.id} closed. Nice work!`);
    }
    if (firstClose) {
      const fresh = await prisma.lead.findUniqueOrThrow({ where: { id }, include: leadInclude });
      await postCrmCard(actor.workspaceId, actor.workspaceSlug, "closed", fresh).catch((e) =>
        console.error("[crm] card failed:", e instanceof Error ? e.message : e),
      );
    }
    realtime().toWorkspaces([actor.workspaceId], "crm:board", {});
  }
}

export async function returnToCloser(actor: CrmActor, id: string, input: unknown) {
  const p = z.object({ reason: z.string().trim().min(3, "Say what the closer needs to fix.").max(1000) }).safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Give a reason.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.returnToCloser)
    throw lead.status === "AWAITING_REVIEW" && !lead.returnedAt && !isFinal(lead.status)
      ? invalid("Mark a status on this application first, then return it to the closer.")
      : forbidden();
  await transition(
    actor,
    lead,
    undefined,
    { returnedAt: new Date(), returnReason: p.data.reason },
    { kind: "returned", note: p.data.reason },
  );
  await notifyCrm(
    lead.closerId,
    actor.workspaceSlug,
    lead.id,
    lead.agency ? `${lead.agency.name} returned an application` : "Application returned to you",
    `${lead.id} needs changes before review.`,
  );
}

/** Admins only: reopens a final lead (Not interested or Deal Closed). Reopening a closed deal reverses its credit. */
export async function reopenLead(actor: CrmActor, id: string, input: unknown) {
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.reopen) throw forbidden();
  const p = z.object({ reason: z.string().trim().min(3, "Give a reason for reopening.").max(1000) }).safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Give a reason.");
  const lastFinal = await prisma.leadEvent.findFirst({
    where: { leadId: id, toStatus: lead.status, fromStatus: { not: null } },
    orderBy: { createdAt: "desc" },
  });
  const back = lastFinal?.fromStatus && !isFinal(lastFinal.fromStatus) ? lastFinal.fromStatus : "AWAITING_REVIEW";
  await transition(
    actor,
    lead,
    undefined,
    { status: back, creditDay: null },
    { kind: "reopened", toStatus: back, note: p.data.reason },
  );
  await prisma.$transaction((tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.lead_reopened",
      targetType: "lead",
      targetId: id,
      ip: actor.ip,
    }),
  );
  if (lead.status === "DEAL_CLOSED") realtime().toWorkspaces([actor.workspaceId], "crm:board", {});
}

export async function addComment(actor: CrmActor, id: string, input: unknown): Promise<LeadCommentDTO> {
  const p = z.object({ body: z.string().trim().min(1, "Write a comment.").max(2000) }).safeParse(input);
  if (!p.success) throw invalid(p.error.issues[0]?.message ?? "Write a comment.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.comment) throw forbidden();
  const c = await prisma.leadComment.create({
    data: { leadId: id, authorId: actor.userId, body: p.data.body },
    include: { author: { select: { id: true, name: true } } },
  });
  publishLeadChange(actor.workspaceId, lead);
  // On an agency's lead, a comment from one side tells the other.
  if (lead.agency) {
    const fromAgency = !!actor.agencyId;
    const to = fromAgency
      ? await companySide(actor.workspaceId, lead)
      : lead.writerId
        ? [lead.writerId]
        : await agencyManagerIds(actor.workspaceId, lead.agency.id);
    const title = fromAgency
      ? `${lead.agency.name} commented`
      : `New comment from ${(await prisma.workspace.findUnique({ where: { id: actor.workspaceId }, select: { name: true } }))?.name ?? "the team"}`;
    for (const u of to.filter((x) => x !== actor.userId))
      await notifyCrm(u, actor.workspaceSlug, lead.id, title, `${lead.id}: ${p.data.body.slice(0, 140)}`);
  }
  return { id: c.id, author: c.author, body: c.body, createdAt: c.createdAt.toISOString() };
}

/** Shows one sensitive value in full. Logged. */
export async function revealSecret(actor: CrmActor, id: string, field: string): Promise<{ value: string }> {
  const fields: SecretField[] = ["ssn", "dob", "medical", "routing", "account", "beneficiaryDob0", "beneficiaryDob1"];
  if (!fields.includes(field as SecretField)) throw invalid("Unknown field.");
  const { lead, rights } = await loadLead(actor, id);
  if (!rights.reveal) throw forbidden();
  const value = secretValue(readSecrets(lead), field as SecretField);
  await prisma.$transaction(async (tx) => {
    await tx.leadEvent.create({ data: { leadId: id, actorId: actor.userId, kind: "revealed", meta: { field } } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.field_revealed",
      targetType: "lead",
      targetId: id,
      ip: actor.ip,
      meta: { field },
    });
  });
  return { value };
}

// ── follow-up reminders (text carries the Lead ID only) ──

const reminderText = (leadId: string) => `Follow up on lead ${leadId}`;

async function setFollowUpReminder(workspaceId: string, userId: string, leadId: string, what: string, at: Date) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  await prisma.reminder.deleteMany({
    where: { workspaceId, userId, text: { startsWith: reminderText(leadId) }, nextRunAt: { not: null } },
  });
  await prisma.reminder.create({
    data: {
      workspaceId,
      userId,
      text: `${reminderText(leadId)} (${what})`,
      timezone: u?.timezone ?? "UTC",
      firstRunAt: at,
      nextRunAt: at,
    },
  });
  realtime().toUsers([userId], "reminders:changed", {});
}

async function clearFollowUpReminders(lead: Pick<Lead, "id" | "workspaceId">) {
  await prisma.reminder.deleteMany({
    where: { workspaceId: lead.workspaceId, text: { startsWith: reminderText(lead.id) }, nextRunAt: { not: null } },
  });
}

// ── realtime and notifications: only to people allowed to see the lead, and never with client details ──

/** Everyone who may see this lead: its closer and writer, its team's leaders, and admins. */
export async function leadAudience(
  workspaceId: string,
  lead: Pick<Lead, "closerId" | "writerId" | "teamId"> & { status?: Lead["status"]; agencyId?: string | null },
): Promise<string[]> {
  const members = await prisma.crmMember.findMany({
    where: {
      workspaceId,
      status: "ACTIVE",
      OR: [
        { role: { in: ["ADMIN", "SUPER_ADMIN"] } },
        ...(lead.teamId ? [{ role: "LEADER" as const, teamId: lead.teamId }] : []),
        { userId: { in: [lead.closerId, ...(lead.writerId ? [lead.writerId] : [])] } },
        // Every one of the company's writing agents can see closed deals (not a partner agency's).
        ...(lead.status === "DEAL_CLOSED"
          ? [{ role: "WRITER" as const, user: { memberships: { some: { workspaceId, agencyId: null } } } }]
          : []),
        // A partner agency's managers see all of its leads.
        ...(lead.agencyId
          ? [
              {
                role: "WRITER" as const,
                user: { memberships: { some: { workspaceId, agencyId: lead.agencyId, agencyManager: true } } },
              },
            ]
          : []),
      ],
    },
    select: { userId: true, role: true },
  });
  return [...new Set(members.map((m) => m.userId))];
}

function publishLeadChange(
  workspaceId: string,
  lead: Pick<Lead, "id" | "closerId" | "writerId" | "teamId" | "status"> & { agencyId?: string | null },
) {
  void leadAudience(workspaceId, lead)
    .then((ids) => realtime().toUsers(ids, "crm:lead", { leadId: lead.id }))
    .catch(() => {});
}

async function notifyCrm(userId: string, slug: string, leadId: string, title: string, body: string) {
  const member = await prisma.crmMember.findFirst({ where: { userId, status: "ACTIVE", workspace: { slug } } });
  if (!member) return;
  await notifyUser(userId, {
    messageId: null,
    conversationId: null,
    threadId: null,
    kind: "crm",
    title,
    body,
    url: `/w/${slug}/crm?lead=${encodeURIComponent(leadId)}`,
  }).catch(() => {});
}

export type { LeadRow };
