import { deleteTeam, renameTeam } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => renameTeam(actor, params.id, asObject(body).name));
export const DELETE = workspaceRoute<P>(async ({ actor, params }) => deleteTeam(actor, params.id));
