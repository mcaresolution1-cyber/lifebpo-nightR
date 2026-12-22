import { muteInCall } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Host: { userId } mutes one person's microphone; { userId: "all" } everyone else's. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  muteInCall(actor, params.id, body),
);
