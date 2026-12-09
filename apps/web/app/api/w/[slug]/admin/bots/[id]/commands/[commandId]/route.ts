import { deleteSlashCommand } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const DELETE = workspaceRoute<{ slug: string; id: string; commandId: string }>(async ({ actor, params }) =>
  deleteSlashCommand(actor, params.id, params.commandId),
);
