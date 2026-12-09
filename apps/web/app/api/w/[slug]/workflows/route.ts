import { listWorkflowTemplates } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listWorkflowTemplates(actor));
