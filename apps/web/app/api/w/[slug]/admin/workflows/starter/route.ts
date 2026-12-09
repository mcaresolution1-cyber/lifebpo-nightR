import { addStarterWorkflows } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const POST = workspaceRoute(async ({ actor }) => ({ added: await addStarterWorkflows(actor) }));
