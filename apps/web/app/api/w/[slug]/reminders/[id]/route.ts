import { deleteReminder } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const DELETE = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => deleteReminder(actor, params.id));
