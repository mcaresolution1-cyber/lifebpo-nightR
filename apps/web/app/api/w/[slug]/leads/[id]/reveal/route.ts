import { revealLead } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** A POST, not a GET: every reveal is logged, so it must never be prefetched or cached. */
export const POST = workspaceRoute<P>(async ({ actor, params }) => revealLead(actor, params.id));
