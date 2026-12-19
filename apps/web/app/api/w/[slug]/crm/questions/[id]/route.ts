import { deleteQuestion, moveQuestion, saveQuestion } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** Admins: edit a question, or { move: "up" | "down" } to reorder it. */
export const PATCH = crmRoute<P>(async ({ actor, params, body }) => {
  const move = (body as { move?: unknown } | null)?.move;
  if (move === "up" || move === "down") return moveQuestion(actor, params.id, move);
  return saveQuestion(actor, body, { id: params.id });
});

export const DELETE = crmRoute<P>(async ({ actor, params }) => deleteQuestion(actor, params.id));
