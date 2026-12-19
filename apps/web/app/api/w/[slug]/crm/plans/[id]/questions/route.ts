import { copyQuestions, listQuestions, saveQuestion } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** A carrier product's application questions, in order (every CRM member: closers answer them). */
export const GET = crmRoute<P>(async ({ actor, params }) => listQuestions(actor, params.id));

/** Admins: add a question, or { copyFrom } to copy another product's questions onto this one. */
export const POST = crmRoute<P>(async ({ actor, params, body }) => {
  const copyFrom = (body as { copyFrom?: unknown } | null)?.copyFrom;
  if (typeof copyFrom === "string") return copyQuestions(actor, { fromPlanId: copyFrom, toPlanId: params.id });
  return saveQuestion(actor, body, { planId: params.id });
});
