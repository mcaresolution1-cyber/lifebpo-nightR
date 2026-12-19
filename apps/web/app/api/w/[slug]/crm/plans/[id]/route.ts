import { deletePlan, movePlan, savePlan } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** Admins: rename or switch a product on/off, or { move: "up" | "down" } to reorder it within its carrier. */
export const PATCH = crmRoute<P>(async ({ actor, params, body }) => {
  const move = (body as { move?: unknown } | null)?.move;
  if (move === "up" || move === "down") return movePlan(actor, params.id, move);
  return savePlan(actor, body, params.id);
});

/** Admins: remove a product (refused while any application uses it). */
export const DELETE = crmRoute<P>(async ({ actor, params }) => deletePlan(actor, params.id));
