import { saveSlashCommand } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { command, description, usage } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  saveSlashCommand(actor, params.id, body),
);
