import { listWorkflowTemplates, saveWorkflowTemplate } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listWorkflowTemplates(actor, { all: true }));
export const POST = workspaceRoute(async ({ actor, body }) => saveWorkflowTemplate(actor, null, body));
