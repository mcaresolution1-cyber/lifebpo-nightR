import { type Lead, type LeadStage, type Prisma, prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "./audit";
import { type Actor, assertCan, can, scopeOf } from "./context";
import { nextSeq } from "./conversations";
import { csvFile } from "./csv";
import { conflict, DomainError, forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { messageInclude, toMessageDTO } from "./message-dto";
import { assertCanPost } from "./messages";
import { notifyUser } from "./notifications";
import { runNumberCheck } from "./number-check";
import { decryptField, encryptField, MASKED, maskPhone, normalizePhone, phoneHash } from "./pii";
import { peopleInScope } from "./scope";

/**
 * Lead board. A lead moves New → Verification → Validation → Closer → Converted (or Rejected). Each stage change
 * posts a card in the lead's channel. Phone, date of birth and address are encrypted at rest and shown masked;
 * revealing or exporting them needs `lead.pii.view` and is written to the audit log.
 */

export const LEAD_STAGES = ["NEW", "VERIFICATION", "VALIDATION", "CLOSER", "CONVERTED", "REJECTED"] as const;
export const OPEN_STAGES: readonly LeadStage[] = ["NEW", "VERIFICATION", "VALIDATION", "CLOSER"];
export const STAGE_LABEL: Record<LeadStage, string> = {
  NEW: "New",
  VERIFICATION: "Verification",
  VALIDATION: "Validation",
  CLOSER: "Closer",
  CONVERTED: "Converted",
  REJECTED: "Rejected",
};

export interface LeadDTO {
  id: string;
  ref: string;
  conversationId: string;
  conversationName: string;
  campaignId: string | null;
  campaignName: string | null;
  customerName: string;
  /** Always masked here; see `revealLead`. */
  phone: string;
  dob: string | null;
  address: string | null;
  notes: string;
  stage: LeadStage;
  assigneeId: string | null;
  assigneeName: string | null;
  createdById: string;
  createdByName: string;
  /** The earlier lead with the same number; `id` is null when the viewer cannot open it. */
  duplicateOf: { id: string | null; ref: string } | null;
  duplicates: number;
  numberCheck: {
    status: "PENDING" | "CLEAR" | "FLAGGED" | "ERROR";
    source: string | null;
    detail: string | null;
    checkedAt: string | null;
  };
  convertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canReveal: boolean;
}

export interface LeadEventDTO {
  id: string;
  kind: "CREATED" | "STAGE" | "ASSIGNED" | "EDITED" | "NUMBER_CHECK";
  actorName: string | null;
  fromStage: LeadStage | null;
  toStage: LeadStage | null;
  detail: string;
  createdAt: string;
}

export interface LeadCardMeta {
  leadId: string;
  ref: string;
  stage: LeadStage;
  fromStage: LeadStage | null;
  customerName: string;
  assigneeName: string | null;
  campaignName: string | null;
}

export const leadRef = (n: number) => `L-${n}`;

const leadInclude = {
  conversation: { select: { name: true } },
  campaign: { select: { name: true } },
  assignee: { select: { name: true } },
  createdBy: { select: { name: true } },
  duplicateOf: { select: { id: true, number: true } },
  _count: { select: { duplicates: true } },
} satisfies Prisma.LeadInclude;

type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadInclude }>;

// ── Access ─────────────────────────────────────────────────────────────────────────────────────────

/** Which leads the actor can see: everything, or leads created by or assigned to people in their scope. */
async function visibleWhere(actor: Actor): Promise<Prisma.LeadWhereInput> {
  assertCan(actor, "lead.manage");
  const people = await peopleInScope(actor, "lead.manage");
  if (people === "all") return { workspaceId: actor.workspaceId };
  const ids = [...people];
  return { workspaceId: actor.workspaceId, OR: [{ assigneeId: { in: ids } }, { createdById: { in: ids } }] };
}

async function piiAccess(actor: Actor): Promise<(lead: Pick<Lead, "assigneeId" | "createdById">) => boolean> {
  if (!can(actor, "lead.pii.view")) return () => false;
  const people = await peopleInScope(actor, "lead.pii.view");
  if (people === "all") return () => true;
  return (l) => (l.assigneeId !== null && people.has(l.assigneeId)) || people.has(l.createdById);
}

function toLeadDTO(l: LeadRow, canReveal: boolean): LeadDTO {
  return {
    id: l.id,
    ref: leadRef(l.number),
    conversationId: l.conversationId,
    conversationName: l.conversation.name ?? "",
    campaignId: l.campaignId,
    campaignName: l.campaign?.name ?? null,
    customerName: l.customerName,
    phone: maskPhone(l.phoneLast4),
    dob: l.dobEnc ? MASKED : null,
    address: l.addressEnc ? MASKED : null,
    notes: l.notes,
    stage: l.stage,
    assigneeId: l.assigneeId,
    assigneeName: l.assignee?.name ?? null,
    createdById: l.createdById,
    createdByName: l.createdBy.name,
    duplicateOf: l.duplicateOf ? { id: l.duplicateOf.id, ref: leadRef(l.duplicateOf.number) } : null,
    duplicates: l._count.duplicates,
    numberCheck: {
      status: l.numberCheckStatus,
      source: l.numberCheckSource,
      detail: l.numberCheckDetail,
      checkedAt: l.numberCheckedAt?.toISOString() ?? null,
    },
    convertedAt: l.convertedAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    canEdit: true,
    canReveal,
  };
}

async function loadLead(actor: Actor, id: string): Promise<LeadRow> {
  if (!z.string().uuid().safeParse(id).success) throw notFound("Lead not found.");
  const lead = await prisma.lead.findFirst({ where: { AND: [await visibleWhere(actor), { id }] }, include: leadInclude });
  if (!lead) throw notFound("Lead not found.");
  return lead;
}

/** Hides the id of duplicates the viewer cannot open (they still see the reference). */
async function hideUnseenDuplicates(actor: Actor, leads: LeadDTO[]): Promise<LeadDTO[]> {
  const ids = [...new Set(leads.flatMap((l) => (l.duplicateOf?.id ? [l.duplicateOf.id] : [])))];
  if (!ids.length) return leads;
  const seen = new Set(
    (await prisma.lead.findMany({ where: { AND: [await visibleWhere(actor), { id: { in: ids } }] }, select: { id: true } })).map(
      (r) => r.id,
    ),
  );
  return leads.map((l) =>
    l.duplicateOf?.id && !seen.has(l.duplicateOf.id) ? { ...l, duplicateOf: { ...l.duplicateOf, id: null } } : l,
  );
}

async function dto(actor: Actor, id: string): Promise<LeadDTO> {
  const lead = await loadLead(actor, id);
  return (await hideUnseenDuplicates(actor, [toLeadDTO(lead, (await piiAccess(actor))(lead))]))[0]!;
}

function changed(workspaceId: string) {
  realtime().toWorkspaces([workspaceId], "ops:changed", { area: "leads" });
}

async function assertAssignee(workspaceId: string, userId: string) {
  const m = await prisma.workspaceMember.findFirst({
    where: { workspaceId, userId, status: "ACTIVE", role: { not: "GUEST" }, user: { isActive: true } },
  });
  if (!m) throw invalid("Leads can only be assigned to active members.");
}

async function name(userId: string) {
  return (await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? "Someone";
}

async function tellAssignee(actor: Actor, lead: { id: string; number: number; customerName: string; assigneeId: string | null }) {
  if (!lead.assigneeId || lead.assigneeId === actor.userId) return;
  await notifyUser(lead.assigneeId, {
    messageId: null,
    conversationId: null,
    threadId: null,
    kind: "lead",
    title: `${await name(actor.userId)} assigned you lead ${leadRef(lead.number)}`,
    body: lead.customerName,
    url: `/w/${actor.workspaceSlug}/leads?lead=${lead.id}`,
  });
}

/** Posts the lead card in its channel (no personal data in it). Returns the message to publish after commit. */
async function postCard(tx: Prisma.TransactionClient, actor: Actor, lead: LeadRow, fromStage: LeadStage | null) {
  const conv = await tx.conversation.findUnique({ where: { id: lead.conversationId }, select: { archivedAt: true } });
  if (!conv || conv.archivedAt) return null;
  const member = await tx.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: lead.conversationId, userId: actor.userId } },
  });
  const seq = await nextSeq(tx, lead.conversationId);
  const meta: LeadCardMeta = {
    leadId: lead.id,
    ref: leadRef(lead.number),
    stage: lead.stage,
    fromStage,
    customerName: lead.customerName,
    assigneeName: lead.assignee?.name ?? null,
    campaignName: lead.campaign?.name ?? null,
  };
  const verb = fromStage ? `moved to ${STAGE_LABEL[lead.stage]}` : "created";
  const msg = await tx.message.create({
    data: {
      conversationId: lead.conversationId,
      seq,
      senderId: member ? actor.userId : null,
      clientMsgId: `lead:${lead.id}:${seq}`,
      kind: "LEAD",
      body: `🗂 Lead ${meta.ref} · ${lead.customerName} ${verb}`,
      meta: meta as unknown as Prisma.InputJsonValue,
    },
    include: messageInclude,
  });
  if (member)
    await tx.conversationMember.update({
      where: { conversationId_userId: { conversationId: lead.conversationId, userId: actor.userId } },
      data: { lastReadSeq: seq, lastDeliveredSeq: seq },
    });
  return toMessageDTO(msg);
}

// ── Reading ────────────────────────────────────────────────────────────────────────────────────────

const listQuery = z.object({
  stage: z.enum(LEAD_STAGES).optional(),
  assigneeId: z.string().min(1).max(64).optional(),
  campaignId: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional(),
  /** Include converted and rejected leads closed more than 30 days ago. */
  all: z.boolean().optional(),
});

export async function listLeads(actor: Actor, input: unknown = {}): Promise<LeadDTO[]> {
  const q = listQuery.safeParse(input);
  if (!q.success) throw invalid("Invalid filter.");
  const f = q.data;
  const recent = new Date(Date.now() - 30 * 24 * 3600_000);
  const search = f.q
    ? /^l-?\d+$/i.test(f.q)
      ? { number: Number(f.q.replace(/\D/g, "")) }
      : normalizePhone(f.q)
        ? { phoneHash: phoneHash(normalizePhone(f.q)!) }
        : { customerName: { contains: f.q, mode: "insensitive" as const } }
    : {};
  const rows = await prisma.lead.findMany({
    where: {
      AND: [
        await visibleWhere(actor),
        f.stage ? { stage: f.stage } : {},
        f.assigneeId ? { assigneeId: f.assigneeId === "none" ? null : f.assigneeId } : {},
        f.campaignId ? { campaignId: f.campaignId } : {},
        search,
        f.all || f.q ? {} : { OR: [{ closedAt: null }, { closedAt: { gte: recent } }] },
      ],
    },
    include: leadInclude,
    orderBy: { updatedAt: "desc" },
    take: 500,
  });
  const reveal = await piiAccess(actor);
  return hideUnseenDuplicates(
    actor,
    rows.map((r) => toLeadDTO(r, reveal(r))),
  );
}

export async function getLead(actor: Actor, id: string): Promise<{ lead: LeadDTO; events: LeadEventDTO[] }> {
  const lead = await dto(actor, id);
  const events = await prisma.leadEvent.findMany({
    where: { leadId: id },
    include: { actor: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return {
    lead,
    events: events.map((e) => ({
      id: e.id,
      kind: e.kind,
      actorName: e.actor?.name ?? null,
      fromStage: e.fromStage,
      toStage: e.toStage,
      detail: e.detail,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

/** Shows the unmasked personal data of one lead, and records that the actor saw it. */
export async function revealLead(
  actor: Actor,
  id: string,
): Promise<{ phone: string; dob: string | null; address: string | null }> {
  const lead = await loadLead(actor, id);
  if (!(await piiAccess(actor))(lead)) throw forbidden("You cannot see this lead's personal details.");
  const out = {
    phone: decryptField(lead.phoneEnc),
    dob: lead.dobEnc ? decryptField(lead.dobEnc) : null,
    address: lead.addressEnc ? decryptField(lead.addressEnc) : null,
  };
  await prisma.$transaction(async (tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.pii_viewed",
      targetType: "lead",
      targetId: lead.id,
      ip: actor.ip ?? null,
      meta: {
        ref: leadRef(lead.number),
        fields: Object.entries(out)
          .filter(([, v]) => v !== null)
          .map(([k]) => k),
      },
    }),
  );
  return out;
}

// ── Creating and editing ───────────────────────────────────────────────────────────────────────────

const text = (max: number, msg: string) => z.string().trim().max(max, msg);
const leadFields = {
  customerName: z.string().trim().min(1, "Enter the customer's name.").max(120, "Names can be at most 120 characters."),
  phone: z.string().trim().min(1, "Enter a phone number.").max(30),
  dob: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker for the date of birth.")
    .refine((d) => !Number.isNaN(Date.parse(d)) && d >= "1900-01-01" && Date.parse(d) < Date.now(), "Enter a real date of birth.")
    .or(z.literal(""))
    .nullish(),
  address: text(300, "Addresses can be at most 300 characters.").nullish(),
  notes: text(2000, "Notes can be at most 2000 characters.").optional(),
  campaignId: z.string().uuid().nullish(),
};

const createInput = z.object({
  ...leadFields,
  conversationId: z.string().uuid({ message: "Choose a channel for the lead's updates." }),
  assigneeId: z.string().min(1).max(64).nullish(),
  /** Save even though another lead has the same phone number. */
  allowDuplicate: z.boolean().optional(),
});

/** Thrown when the phone number matches existing leads; the client may resubmit with allowDuplicate. */
export class DuplicateLeadError extends DomainError {
  constructor(readonly matches: { id: string | null; ref: string; stage: LeadStage | null }[]) {
    super(`A lead with this phone number already exists (${matches.map((m) => m.ref).join(", ")}).`, "CONFLICT");
  }
}

async function findDuplicates(actor: Actor, hash: string, exceptId?: string) {
  const rows = await prisma.lead.findMany({
    where: { workspaceId: actor.workspaceId, phoneHash: hash, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, number: true, stage: true, assigneeId: true, createdById: true },
    orderBy: { number: "asc" },
    take: 5,
  });
  // People only learn the reference of duplicates they cannot open, never their contents.
  const visible = new Set(
    (
      await prisma.lead.findMany({
        where: { AND: [await visibleWhere(actor), { id: { in: rows.map((r) => r.id) } }] },
        select: { id: true },
      })
    ).map((r) => r.id),
  );
  return rows.map((r) => ({
    id: visible.has(r.id) ? r.id : null,
    ref: leadRef(r.number),
    stage: visible.has(r.id) ? r.stage : null,
  }));
}

async function assertCampaign(workspaceId: string, campaignId: string | null | undefined) {
  if (!campaignId) return;
  const t = await prisma.team.findFirst({ where: { id: campaignId, workspaceId } });
  if (!t) throw invalid("Campaign not found.");
}

export async function createLead(actor: Actor, input: unknown): Promise<LeadDTO> {
  assertCan(actor, "lead.manage");
  const parsed = createInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the lead's details.");
  const d = parsed.data;
  const phone = normalizePhone(d.phone);
  if (!phone) throw invalid("Enter a valid phone number (7 to 15 digits).");
  const hash = phoneHash(phone);

  const conv = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: d.conversationId, userId: actor.userId } },
    include: { conversation: true },
  });
  if (!conv || conv.conversation.workspaceId !== actor.workspaceId || conv.conversation.kind !== "CHANNEL")
    throw invalid("Choose a channel you are in for the lead's updates.");
  if (conv.conversation.archivedAt) throw invalid("That channel is archived.");
  assertCanPost(actor, conv);
  await assertCampaign(actor.workspaceId, d.campaignId);
  const assigneeId = d.assigneeId ?? actor.userId;
  await assertAssignee(actor.workspaceId, assigneeId);

  const dups = await findDuplicates(actor, hash);
  if (dups.length && !d.allowDuplicate) throw new DuplicateLeadError(dups);
  const firstDup = dups.length
    ? await prisma.lead.findFirst({
        where: { workspaceId: actor.workspaceId, phoneHash: hash },
        orderBy: { number: "asc" },
        select: { id: true },
      })
    : null;

  const { lead, card } = await prisma.$transaction(async (tx) => {
    // Serializes numbering per workspace.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leads:${actor.workspaceId}`}))`;
    const last = await tx.lead.aggregate({ where: { workspaceId: actor.workspaceId }, _max: { number: true } });
    const created = await tx.lead.create({
      data: {
        workspaceId: actor.workspaceId,
        number: (last._max.number ?? 1000) + 1,
        conversationId: d.conversationId,
        campaignId: d.campaignId ?? null,
        customerName: d.customerName,
        phoneEnc: encryptField(phone),
        phoneHash: hash,
        phoneLast4: phone.slice(-4),
        dobEnc: d.dob ? encryptField(d.dob) : null,
        addressEnc: d.address ? encryptField(d.address) : null,
        notes: d.notes ?? "",
        assigneeId,
        createdById: actor.userId,
        duplicateOfId: firstDup?.id ?? null,
        events: {
          create: {
            actorId: actor.userId,
            kind: "CREATED",
            toStage: "NEW",
            detail: firstDup ? "Saved although the phone number matches another lead." : "",
          },
        },
      },
      include: leadInclude,
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.created",
      targetType: "lead",
      targetId: created.id,
      meta: { ref: leadRef(created.number), duplicate: Boolean(firstDup) },
    });
    return { lead: created, card: await postCard(tx, actor, created, null) };
  });
  if (card) realtime().toConversation(lead.conversationId, "message:new", card);
  await recheck(lead.id, actor.workspaceId, phone, hash);
  changed(actor.workspaceId);
  await tellAssignee(actor, lead);
  return dto(actor, lead.id);
}

const updateInput = z
  .object({ ...leadFields, customerName: leadFields.customerName.optional(), phone: leadFields.phone.optional() })
  .strict();

export async function updateLead(actor: Actor, id: string, input: unknown): Promise<LeadDTO> {
  const lead = await loadLead(actor, id);
  const parsed = updateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Check the lead's details.");
  const d = parsed.data;
  // Changing personal data needs the right to see it, so nobody overwrites what they cannot check.
  const touchesPii = d.phone !== undefined || d.dob !== undefined || d.address !== undefined;
  if (touchesPii && !(await piiAccess(actor))(lead)) throw forbidden("You cannot change this lead's personal details.");
  await assertCampaign(actor.workspaceId, d.campaignId);
  const data: Prisma.LeadUpdateInput = {};
  const fields: string[] = [];
  let phone: string | null = null;
  if (d.customerName !== undefined && d.customerName !== lead.customerName)
    ((data.customerName = d.customerName), fields.push("name"));
  if (d.notes !== undefined && d.notes !== lead.notes) ((data.notes = d.notes), fields.push("notes"));
  if (d.campaignId !== undefined && d.campaignId !== lead.campaignId)
    ((data.campaign = d.campaignId ? { connect: { id: d.campaignId } } : { disconnect: true }), fields.push("campaign"));
  if (d.phone !== undefined) {
    phone = normalizePhone(d.phone);
    if (!phone) throw invalid("Enter a valid phone number (7 to 15 digits).");
    if (phoneHash(phone) !== lead.phoneHash) {
      Object.assign(data, {
        phoneEnc: encryptField(phone),
        phoneHash: phoneHash(phone),
        phoneLast4: phone.slice(-4),
        numberCheckStatus: "PENDING",
      });
      fields.push("phone");
    } else phone = null;
  }
  if (d.dob !== undefined) ((data.dobEnc = d.dob ? encryptField(d.dob) : null), fields.push("date of birth"));
  if (d.address !== undefined) ((data.addressEnc = d.address ? encryptField(d.address) : null), fields.push("address"));
  if (!fields.length) return dto(actor, id);
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id }, data });
    await tx.leadEvent.create({
      data: { leadId: id, actorId: actor.userId, kind: "EDITED", detail: `Changed ${fields.join(", ")}.` },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.updated",
      targetType: "lead",
      targetId: id,
      meta: { ref: leadRef(lead.number), fields },
    });
  });
  if (phone) await recheck(id, actor.workspaceId, phone, phoneHash(phone));
  changed(actor.workspaceId);
  return dto(actor, id);
}

const moveInput = z.object({
  stage: z.enum(LEAD_STAGES),
  note: z.string().trim().max(500, "Notes can be at most 500 characters.").optional(),
});

/**
 * Moves a lead to another stage and posts a card in its channel. Converted and rejected leads can only be reopened
 * by people who manage every lead; a number flagged by the number check cannot reach Closer or Converted.
 */
export async function moveLead(actor: Actor, id: string, input: unknown): Promise<LeadDTO> {
  const lead = await loadLead(actor, id);
  const parsed = moveInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Choose a stage.");
  const { stage, note } = parsed.data;
  if (stage === lead.stage) return dto(actor, id);
  if (!OPEN_STAGES.includes(lead.stage) && scopeOf(actor, "lead.manage") !== "all")
    throw forbidden("Only lead managers for the whole workspace can reopen a closed lead.");
  if (lead.numberCheckStatus === "FLAGGED" && (stage === "CLOSER" || stage === "CONVERTED"))
    throw invalid("This number is on a do-not-call list, so the lead cannot go to the closer or be converted.");
  const now = new Date();
  const closing = stage === "CONVERTED" || stage === "REJECTED";
  const { updated, card } = await prisma.$transaction(async (tx) => {
    // Optimistic check: someone else may have moved it a moment ago.
    const res = await tx.lead.updateMany({
      where: { id, stage: lead.stage },
      data: {
        stage,
        closedAt: closing ? now : null,
        convertedAt: stage === "CONVERTED" ? now : null,
        convertedById: stage === "CONVERTED" ? (lead.assigneeId ?? actor.userId) : null,
      },
    });
    if (res.count === 0) throw conflict("Someone else just moved this lead. Refresh to see its stage.");
    await tx.leadEvent.create({
      data: { leadId: id, actorId: actor.userId, kind: "STAGE", fromStage: lead.stage, toStage: stage, detail: note ?? "" },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.stage_changed",
      targetType: "lead",
      targetId: id,
      meta: { ref: leadRef(lead.number), from: lead.stage, to: stage },
    });
    const fresh = await tx.lead.findUniqueOrThrow({ where: { id }, include: leadInclude });
    return { updated: fresh, card: await postCard(tx, actor, fresh, lead.stage) };
  });
  if (card) realtime().toConversation(updated.conversationId, "message:new", card);
  changed(actor.workspaceId);
  return dto(actor, id);
}

export async function assignLead(actor: Actor, id: string, assigneeId: unknown): Promise<LeadDTO> {
  const lead = await loadLead(actor, id);
  const parsed = z.string().min(1).max(64).nullable().safeParse(assigneeId);
  if (!parsed.success) throw invalid("Choose who to assign the lead to.");
  const to = parsed.data;
  if (to === lead.assigneeId) return dto(actor, id);
  if (to) await assertAssignee(actor.workspaceId, to);
  const toName = to ? await name(to) : null;
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id }, data: { assigneeId: to } });
    await tx.leadEvent.create({
      data: { leadId: id, actorId: actor.userId, kind: "ASSIGNED", detail: toName ? `Assigned to ${toName}.` : "Unassigned." },
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.assigned",
      targetType: "lead",
      targetId: id,
      meta: { ref: leadRef(lead.number), assigneeId: to },
    });
  });
  changed(actor.workspaceId);
  await tellAssignee(actor, { ...lead, assigneeId: to });
  // After handing a lead off, the actor may no longer see it.
  const still = await prisma.lead.findFirst({ where: { AND: [await visibleWhere(actor), { id }] }, select: { id: true } });
  if (!still) return { ...toLeadDTO(lead, false), assigneeId: to, assigneeName: toName, canEdit: false };
  return dto(actor, id);
}

// ── Number check ───────────────────────────────────────────────────────────────────────────────────

async function recheck(leadId: string, workspaceId: string, phone: string, hash: string) {
  const result = await runNumberCheck({ workspaceId, phone, phoneHash: hash });
  await prisma.$transaction([
    prisma.lead.update({
      where: { id: leadId },
      data: {
        numberCheckStatus: result.status,
        numberCheckSource: result.source,
        numberCheckDetail: result.detail || null,
        numberCheckedAt: result.checkedAt,
      },
    }),
    prisma.leadEvent.create({
      data: {
        leadId,
        kind: "NUMBER_CHECK",
        detail:
          result.status === "CLEAR"
            ? "Number check: clear."
            : result.status === "FLAGGED"
              ? `Number check: listed (${result.detail}).`
              : `Number check failed: ${result.detail}`,
      },
    }),
  ]);
}

export async function checkLeadNumber(actor: Actor, id: string): Promise<LeadDTO> {
  const lead = await loadLead(actor, id);
  await recheck(id, actor.workspaceId, decryptField(lead.phoneEnc), lead.phoneHash);
  changed(actor.workspaceId);
  return dto(actor, id);
}

// ── Do-not-call list ───────────────────────────────────────────────────────────────────────────────

function assertManagesDnc(actor: Actor) {
  if (scopeOf(actor, "lead.manage") !== "all")
    throw forbidden("Only lead managers for the whole workspace can edit the do-not-call list.");
}

export async function listDnc(actor: Actor) {
  assertManagesDnc(actor);
  const rows = await prisma.dncEntry.findMany({
    where: { workspaceId: actor.workspaceId },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  return rows.map((r) => ({ id: r.id, phone: maskPhone(r.phoneLast4), reason: r.reason, createdAt: r.createdAt.toISOString() }));
}

const dncInput = z.object({
  numbers: z.string().max(50_000, "Paste at most a few thousand numbers at a time."),
  reason: z.string().trim().max(200, "Reasons can be at most 200 characters.").default(""),
});

/** Adds numbers (one per line or comma-separated) to the internal list, then re-checks open leads that match. */
export async function addDnc(actor: Actor, input: unknown): Promise<{ added: number; invalid: number; leadsFlagged: number }> {
  assertManagesDnc(actor);
  const parsed = dncInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Paste the numbers to add.");
  const raw = parsed.data.numbers
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!raw.length) throw invalid("Paste the numbers to add.");
  const phones = raw.map(normalizePhone);
  const good = [...new Map(phones.filter((p): p is string => p !== null).map((p) => [phoneHash(p), p])).entries()];
  const result = await prisma.$transaction(async (tx) => {
    const created = await tx.dncEntry.createMany({
      data: good.map(([hash, p]) => ({
        workspaceId: actor.workspaceId,
        phoneHash: hash,
        phoneLast4: p.slice(-4),
        reason: parsed.data.reason,
        addedById: actor.userId,
      })),
      skipDuplicates: true,
    });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "dnc.added",
      targetType: "workspace",
      targetId: actor.workspaceId,
      meta: { count: created.count },
    });
    return created.count;
  });
  const hits = await prisma.lead.findMany({
    where: { workspaceId: actor.workspaceId, phoneHash: { in: good.map(([h]) => h) }, closedAt: null },
    select: { id: true, phoneEnc: true, phoneHash: true },
  });
  for (const l of hits) await recheck(l.id, actor.workspaceId, decryptField(l.phoneEnc), l.phoneHash);
  if (hits.length) changed(actor.workspaceId);
  return { added: result, invalid: phones.length - phones.filter(Boolean).length, leadsFlagged: hits.length };
}

export async function removeDnc(actor: Actor, id: string) {
  assertManagesDnc(actor);
  const res = await prisma.$transaction(async (tx) => {
    const r = await tx.dncEntry.deleteMany({ where: { id, workspaceId: actor.workspaceId } });
    if (r.count)
      await appendAudit(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "dnc.removed",
        targetType: "dnc",
        targetId: id,
      });
    return r.count;
  });
  if (!res) throw notFound("Number not found.");
}

// ── Export ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Leads the actor can see, as CSV. Personal data is included only when asked for and allowed (per lead); the
 * export and whether it held personal data go to the audit log.
 */
export async function leadsCsv(actor: Actor, opts: { includePii: boolean }): Promise<string> {
  assertCan(actor, "data.export");
  const rows = await prisma.lead.findMany({
    where: await visibleWhere(actor),
    include: leadInclude,
    orderBy: { number: "asc" },
    take: 50_000,
  });
  const reveal = await piiAccess(actor);
  if (opts.includePii && !can(actor, "lead.pii.view")) throw forbidden("You cannot export leads' personal details.");
  let unmasked = 0;
  const lines = rows.map((l) => {
    const pii = opts.includePii && reveal(l);
    if (pii) unmasked++;
    return [
      leadRef(l.number),
      STAGE_LABEL[l.stage],
      l.customerName,
      pii ? decryptField(l.phoneEnc) : maskPhone(l.phoneLast4),
      l.dobEnc ? (pii ? decryptField(l.dobEnc) : MASKED) : "",
      l.addressEnc ? (pii ? decryptField(l.addressEnc) : MASKED) : "",
      l.campaign?.name ?? "",
      l.assignee?.name ?? "",
      l.createdBy.name,
      l.numberCheckStatus,
      l.createdAt.toISOString(),
      l.convertedAt?.toISOString() ?? "",
    ];
  });
  await prisma.$transaction(async (tx) =>
    appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "lead.exported",
      targetType: "workspace",
      targetId: actor.workspaceId,
      ip: actor.ip ?? null,
      meta: { rows: rows.length, withPersonalData: unmasked },
    }),
  );
  return csvFile(
    [
      "Lead",
      "Stage",
      "Customer",
      "Phone",
      "Date of birth",
      "Address",
      "Campaign",
      "Assignee",
      "Created by",
      "Number check",
      "Created",
      "Converted",
    ],
    lines,
  );
}

/** Channels the actor can post lead updates to, and campaigns, for the new-lead form. */
export async function leadFormOptions(actor: Actor) {
  assertCan(actor, "lead.manage");
  const [channels, campaigns] = await Promise.all([
    prisma.conversation.findMany({
      where: {
        workspaceId: actor.workspaceId,
        kind: "CHANNEL",
        archivedAt: null,
        members: { some: { userId: actor.userId } },
        ...(can(actor, "announcement.post") ? {} : { isAnnouncement: false }),
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.team.findMany({
      where: { workspaceId: actor.workspaceId, kind: "CAMPAIGN" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return {
    channels: channels.map((c) => ({ id: c.id, name: c.name ?? "" })),
    campaigns,
    canManageDnc: scopeOf(actor, "lead.manage") === "all",
  };
}
