import { assignLead } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const POST = workspaceRoute<P>(async ({ actor, params, body }) =>
  assignLead(actor, params.id, asObject(body).assigneeId ?? null),
);
