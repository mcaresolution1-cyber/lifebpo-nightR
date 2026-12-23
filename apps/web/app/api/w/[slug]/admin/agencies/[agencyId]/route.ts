import { agencyPeople, saveAgency } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; agencyId: string };

/** The agency's people and open invites. */
export const GET = workspaceRoute<P>(async ({ actor, params }) => agencyPeople(actor, params.agencyId));
export const PUT = workspaceRoute<P>(async ({ actor, params, body }) => saveAgency(actor, params.agencyId, body));
