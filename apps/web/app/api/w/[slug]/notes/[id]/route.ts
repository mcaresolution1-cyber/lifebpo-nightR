import { deleteNote, renameNote } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { title } */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => renameNote(actor, params.id, body));
export const DELETE = workspaceRoute<P>(async ({ actor, params }) => deleteNote(actor, params.id));
