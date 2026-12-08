import { snoozeReminder } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body: { at } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  snoozeReminder(actor, params.id, body),
);
