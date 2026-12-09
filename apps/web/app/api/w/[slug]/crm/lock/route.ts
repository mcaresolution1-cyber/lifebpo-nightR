import { lockCrm } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const POST = workspaceRoute(async ({ actor, sessionId }) => lockCrm(actor, sessionId));
