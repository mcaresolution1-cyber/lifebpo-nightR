import { myRawAccess, rawAccessLog, requestRawAccess } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** ?scope=mine: grants I made; otherwise every reasoned access in my scope. */
export const GET = workspaceRoute(async ({ actor, request }) =>
  new URL(request.url).searchParams.get("scope") === "mine" ? myRawAccess(actor) : rawAccessLog(actor),
);

/** { subjectId, reason, details, from, to } → a 24-hour grant; the person is told who, when and why. */
export const POST = workspaceRoute(async ({ actor, body }) => requestRawAccess(actor, body));
