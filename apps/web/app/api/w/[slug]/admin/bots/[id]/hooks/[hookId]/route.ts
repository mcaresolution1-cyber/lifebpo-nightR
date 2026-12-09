import { deleteIncomingWebhook } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const DELETE = workspaceRoute<{ slug: string; id: string; hookId: string }>(async ({ actor, params }) =>
  deleteIncomingWebhook(actor, params.id, params.hookId),
);
