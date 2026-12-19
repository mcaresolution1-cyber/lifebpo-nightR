import { prisma, type Prisma } from "@teamhub/db";
import { z } from "zod";
import { appendAudit } from "../audit";
import { invalid, notFound } from "../errors";
import { assertCrmAdmin, type CrmActor } from "./access";
import { type CarrierQuestion, QUESTION_KINDS } from "./form";

/**
 * Carrier application questions: each carrier product (an entry of the Primary carrier list) has its own packet of
 * questions, which CRM admins add, edit, reorder and remove under CRM Settings. The closer answers the primary
 * carrier's questions in section 6; the backup carrier never opens any.
 */

export interface QuestionDTO extends CarrierQuestion {
  planId: string;
  sort: number;
}

const toDTO = (q: {
  id: string;
  planId: string;
  sort: number;
  label: string;
  help: string;
  kind: CarrierQuestion["kind"];
  options: string[];
  required: boolean;
}): QuestionDTO => ({
  id: q.id,
  planId: q.planId,
  sort: q.sort,
  label: q.label,
  help: q.help,
  kind: q.kind,
  options: q.options,
  required: q.required,
});

/** Ids come from URLs: anything that is not a UUID is simply not found. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertId(id: string | undefined, what = "Not found.") {
  if (!id || !UUID.test(id)) throw notFound(what);
}

async function productIn(workspaceId: string, planId: string) {
  assertId(planId, "Carrier not found.");
  const p = await prisma.crmPlan.findFirst({
    where: { id: planId, carrier: { workspaceId } },
    include: { carrier: { select: { name: true } } },
  });
  if (!p) throw notFound("Carrier not found.");
  return p;
}

/** A product's questions, in order. Every CRM member can read them (closers answer them). */
export async function listQuestions(actor: CrmActor, planId: string): Promise<QuestionDTO[]> {
  await productIn(actor.workspaceId, planId);
  return questionsOf(planId);
}

/** No permission check: callers have already checked the product belongs to the actor's workspace. */
export async function questionsOf(planId: string): Promise<QuestionDTO[]> {
  const rows = await prisma.crmQuestion.findMany({ where: { planId }, orderBy: [{ sort: "asc" }, { createdAt: "asc" }] });
  return rows.map(toDTO);
}

const questionInput = z
  .object({
    label: z.string().trim().min(1, "Enter the question.").max(300, "Keep the question under 300 characters."),
    help: z.string().trim().max(300).default(""),
    kind: z.enum(QUESTION_KINDS),
    options: z.array(z.string().trim().min(1).max(100)).max(30, "Use 30 options or fewer.").default([]),
    required: z.boolean().default(true),
  })
  .transform((q) => ({ ...q, options: q.kind === "CHOICE" ? [...new Set(q.options)] : [] }))
  .refine((q) => q.kind !== "CHOICE" || q.options.length >= 2, "Give at least two options.");

/** Adds a question to the end of a product's packet (`planId`), or edits one (`id`). Admins only. */
export async function saveQuestion(actor: CrmActor, input: unknown, ids: { planId?: string; id?: string }) {
  assertCrmAdmin(actor);
  const parsed = questionInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid question.");
  const d = parsed.data;
  if (ids.id) assertId(ids.id, "Question not found.");
  else assertId(ids.planId, "Carrier not found.");
  return prisma.$transaction(async (tx) => {
    let row;
    if (ids.id) {
      const cur = await tx.crmQuestion.findFirst({
        where: { id: ids.id, plan: { carrier: { workspaceId: actor.workspaceId } } },
      });
      if (!cur) throw notFound("Question not found.");
      row = await tx.crmQuestion.update({ where: { id: cur.id }, data: d });
    } else {
      const plan = await tx.crmPlan.findFirst({ where: { id: ids.planId ?? "", carrier: { workspaceId: actor.workspaceId } } });
      if (!plan) throw notFound("Carrier not found.");
      const top = await tx.crmQuestion.aggregate({ where: { planId: plan.id }, _max: { sort: true } });
      row = await tx.crmQuestion.create({ data: { ...d, planId: plan.id, sort: (top._max.sort ?? 0) + 1 } });
    }
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: ids.id ? "crm.question.updated" : "crm.question.added",
      targetType: "crm_question",
      targetId: row.id,
      meta: { planId: row.planId },
    });
    return toDTO(row);
  });
}

export async function deleteQuestion(actor: CrmActor, id: string) {
  assertCrmAdmin(actor);
  assertId(id, "Question not found.");
  await prisma.$transaction(async (tx) => {
    const q = await tx.crmQuestion.findFirst({ where: { id, plan: { carrier: { workspaceId: actor.workspaceId } } } });
    if (!q) throw notFound("Question not found.");
    await tx.crmQuestion.delete({ where: { id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.question.removed",
      targetType: "crm_question",
      targetId: id,
      meta: { planId: q.planId, label: q.label },
    });
  });
}

/** Moves a question one place up or down in its packet. */
export async function moveQuestion(actor: CrmActor, id: string, direction: "up" | "down") {
  assertCrmAdmin(actor);
  assertId(id, "Question not found.");
  await prisma.$transaction(async (tx) => {
    const q = await tx.crmQuestion.findFirst({ where: { id, plan: { carrier: { workspaceId: actor.workspaceId } } } });
    if (!q) throw notFound("Question not found.");
    const all = await tx.crmQuestion.findMany({ where: { planId: q.planId }, orderBy: [{ sort: "asc" }, { createdAt: "asc" }] });
    await reorder(all, id, direction, (rowId, sort) => tx.crmQuestion.update({ where: { id: rowId }, data: { sort } }));
  });
}

/** Swaps an item with its neighbour and renumbers the list 1..n. */
export async function reorder<T extends { id: string }>(
  rows: T[],
  id: string,
  direction: "up" | "down",
  write: (id: string, sort: number) => Prisma.PrismaPromise<unknown> | Promise<unknown>,
) {
  const i = rows.findIndex((r) => r.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return;
  const next = [...rows];
  [next[i], next[j]] = [next[j]!, next[i]!];
  for (const [n, r] of next.entries()) await write(r.id, n + 1);
}

/** Copies every question of one product onto the end of another (e.g. Level and Graded plans of one carrier). */
export async function copyQuestions(actor: CrmActor, input: unknown) {
  assertCrmAdmin(actor);
  const parsed = z.object({ fromPlanId: z.string().uuid(), toPlanId: z.string().uuid() }).safeParse(input);
  if (!parsed.success || parsed.data.fromPlanId === parsed.data.toPlanId) throw invalid("Choose another carrier to copy from.");
  const { fromPlanId, toPlanId } = parsed.data;
  await Promise.all([productIn(actor.workspaceId, fromPlanId), productIn(actor.workspaceId, toPlanId)]);
  return prisma.$transaction(async (tx) => {
    const from = await tx.crmQuestion.findMany({
      where: { planId: fromPlanId },
      orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
    });
    if (!from.length) throw invalid("That carrier has no questions to copy.");
    const top = await tx.crmQuestion.aggregate({ where: { planId: toPlanId }, _max: { sort: true } });
    let sort = top._max.sort ?? 0;
    for (const q of from)
      await tx.crmQuestion.create({
        data: {
          planId: toPlanId,
          sort: ++sort,
          label: q.label,
          help: q.help,
          kind: q.kind,
          options: q.options,
          required: q.required,
        },
      });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.question.copied",
      targetType: "crm_plan",
      targetId: toPlanId,
      meta: { fromPlanId, count: from.length },
    });
    return { copied: from.length };
  });
}

// ── Carriers and products: remove and reorder (add, rename and switch off are in access.ts) ──

const usedBy = (planIds: string[]) =>
  prisma.lead.count({ where: { OR: [{ planId: { in: planIds } }, { backupPlanId: { in: planIds } }] } });

const IN_USE = (n: number, what: string) =>
  invalid(
    `This ${what} is on ${n} application${n === 1 ? "" : "s"}, so it cannot be removed. Switch it off instead: it leaves both carrier lists and those applications keep it.`,
  );

/** Removes a product and its questions. Refused while any application names it as primary or backup carrier. */
export async function deletePlan(actor: CrmActor, id: string) {
  assertCrmAdmin(actor);
  const plan = await productIn(actor.workspaceId, id);
  const n = await usedBy([id]);
  if (n) throw IN_USE(n, "carrier");
  await prisma.$transaction(async (tx) => {
    await tx.crmPlan.delete({ where: { id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.product.removed",
      targetType: "crm_plan",
      targetId: id,
      meta: { carrier: plan.carrier.name, name: plan.name },
    });
  });
}

/** Removes a carrier company with its products and questions. Refused while any application uses one of them. */
export async function deleteCarrier(actor: CrmActor, id: string) {
  assertCrmAdmin(actor);
  assertId(id, "Carrier not found.");
  const c = await prisma.crmCarrier.findFirst({ where: { id, workspaceId: actor.workspaceId }, include: { plans: true } });
  if (!c) throw notFound("Carrier not found.");
  const n = (await usedBy(c.plans.map((p) => p.id))) + (await prisma.lead.count({ where: { carrierId: id } }));
  if (n) throw IN_USE(n, "carrier company");
  await prisma.$transaction(async (tx) => {
    await tx.crmCarrier.delete({ where: { id } });
    await appendAudit(tx, {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action: "crm.carrier.removed",
      targetType: "crm_carrier",
      targetId: id,
      meta: { name: c.name, products: c.plans.length },
    });
  });
}

/** Moves a product one place up or down within its carrier (and so in the Primary and Backup carrier lists). */
export async function movePlan(actor: CrmActor, id: string, direction: "up" | "down") {
  assertCrmAdmin(actor);
  const plan = await productIn(actor.workspaceId, id);
  await prisma.$transaction(async (tx) => {
    const siblings = await tx.crmPlan.findMany({
      where: { carrierId: plan.carrierId },
      orderBy: [{ sort: "asc" }, { name: "asc" }],
    });
    const slots = siblings.map((p) => p.sort);
    // Keep the carrier's place in the list: reuse its own sort numbers, just in the new order.
    const uniq = new Set(slots).size === slots.length ? slots : null;
    await reorder(siblings, id, direction, (rowId, n) =>
      tx.crmPlan.update({ where: { id: rowId }, data: { sort: uniq ? uniq[n - 1]! : (siblings[0]?.sort ?? 0) + n - 1 } }),
    );
  });
}
