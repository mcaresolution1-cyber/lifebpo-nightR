import { setConversationNotify } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body may contain: level ("DEFAULT" | "ALL" | "MENTIONS" | "NONE"), mutedUntil (ISO time or null). */
export const PATCH = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  setConversationNotify(actor, params.id, body),
);
