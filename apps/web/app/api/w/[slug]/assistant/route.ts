import { runAssistant } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { conversationId, kind: "summary" | "draft" | "actions", instruction? } → AssistantResult */
export const POST = workspaceRoute(async ({ actor, body }) => runAssistant(actor, body));
