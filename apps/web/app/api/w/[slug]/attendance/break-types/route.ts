import { activeBreakTypes, saveBreakType } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => activeBreakTypes(actor.workspaceId));

/** { name, paid, maxMinutes } (admins). */
export const POST = workspaceRoute(async ({ actor, body }) => saveBreakType(actor, null, body));
