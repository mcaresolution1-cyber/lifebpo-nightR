import { decideWorkflowRequest } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** { decision: "approve" | "reject", comment } */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => decideWorkflowRequest(actor, params.id, body));
