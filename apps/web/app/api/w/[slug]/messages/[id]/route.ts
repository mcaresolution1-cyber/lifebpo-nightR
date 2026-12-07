import { deleteMessage, editMessage } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { body } */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) =>
  editMessage(actor, params.id, String(asObject(body).body ?? "")),
);

export const DELETE = workspaceRoute<P>(async ({ actor, params }) => deleteMessage(actor, params.id));
