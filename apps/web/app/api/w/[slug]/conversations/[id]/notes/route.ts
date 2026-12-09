import { createNote, listNotes } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => listNotes(actor, params.id));

/** Body: { title } */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => createNote(actor, params.id, body));
