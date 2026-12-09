import { saveWorkflowTemplate } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => saveWorkflowTemplate(actor, params.id, body));
