import { listNoteVersions, saveNoteVersion } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => listNoteVersions(actor, params.id));
/** Saves the current document as a version. */
export const POST = workspaceRoute<P>(async ({ actor, params }) => saveNoteVersion(actor, params.id));
