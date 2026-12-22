import { setHand } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { raised } raises or lowers my hand; the host may lower someone else's with { raised: false, userId }. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  setHand(actor, params.id, body),
);
