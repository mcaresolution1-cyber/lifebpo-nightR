import { listShifts, saveShift } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listShifts(actor));
export const POST = workspaceRoute(async ({ actor, body }) => saveShift(actor, null, body));
