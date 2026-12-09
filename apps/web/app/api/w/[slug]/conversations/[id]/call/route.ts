import { getActiveCall, startOrJoinCall } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** The conversation's active call, or null. */
export const GET = workspaceRoute<P>(async ({ actor, params }) => ({ call: await getActiveCall(actor, params.id) }));

/** Start a call (or join the one going). Body: { kind: "AUDIO" | "VIDEO" }. Returns the media server address and a token. */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => startOrJoinCall(actor, params.id, asObject(body).kind));
