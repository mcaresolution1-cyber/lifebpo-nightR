import { assistantSettings, invalid, setAssistantEnabled } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => assistantSettings(actor));

/** { enabled: boolean } */
export const PATCH = workspaceRoute(async ({ actor, body }) => {
  const enabled = (body as { enabled?: unknown } | null)?.enabled;
  if (typeof enabled !== "boolean") throw invalid('Send {"enabled": true} or {"enabled": false}.');
  await setAssistantEnabled(actor, enabled);
  return assistantSettings(actor);
});
