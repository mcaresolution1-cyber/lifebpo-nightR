import { deleteMessage, editMessage } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { content } (rich text) or { body } (plain text) */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body);
  return editMessage(
    actor,
    params.id,
    input.content !== undefined ? { content: input.content } : { body: String(input.body ?? "") },
  );
});

export const DELETE = workspaceRoute<P>(async ({ actor, params }) => deleteMessage(actor, params.id));
