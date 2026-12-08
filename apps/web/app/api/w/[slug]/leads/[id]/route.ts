import { getLead, updateLead } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => getLead(actor, params.id));
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => updateLead(actor, params.id, body));
