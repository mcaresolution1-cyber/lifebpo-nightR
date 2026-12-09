import { unlockCrm } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { pin }: unlocks the CRM on this device. */
export const POST = workspaceRoute(async ({ actor, body, sessionId }) => unlockCrm(actor, sessionId, body));
