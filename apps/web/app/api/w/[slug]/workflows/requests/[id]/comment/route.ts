import { commentWorkflowRequest } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const POST = workspaceRoute<P>(async ({ actor, params, body }) =>
  commentWorkflowRequest(actor, params.id, asObject(body).comment),
);
