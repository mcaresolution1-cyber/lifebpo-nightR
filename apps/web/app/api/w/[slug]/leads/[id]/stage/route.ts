import { moveLead } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const POST = workspaceRoute<P>(async ({ actor, params, body }) => moveLead(actor, params.id, body));
