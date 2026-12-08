import { addDnc, listDnc } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listDnc(actor));
export const POST = workspaceRoute(async ({ actor, body }) => addDnc(actor, body));
