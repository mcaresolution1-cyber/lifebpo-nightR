import { setConversationRestrictions } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body: { restrictDownload?, restrictForward?, retentionDays? } */
export const PATCH = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  setConversationRestrictions(actor, params.id, body),
);
