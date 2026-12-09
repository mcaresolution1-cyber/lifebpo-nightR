import { setAttendanceNote } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) =>
  setAttendanceNote(actor, params.id, asObject(body).note),
);
