import { shiftGate } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** The check-in prompt and the post-shift lock for the app shell (answers even while locked). */
export const GET = workspaceRoute(async ({ actor }) => shiftGate(actor), { allowWhenLocked: true });
