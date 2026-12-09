import { activateCrm } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** First entry: { code, pin }. */
export const POST = workspaceRoute(async ({ actor, body, sessionId }) => activateCrm(actor, sessionId, body));
