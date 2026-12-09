import { setReaction } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { emoji, on } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) => {
  const input = asObject(body);
  return setReaction(actor, params.id, String(input.emoji ?? ""), input.on !== false);
});
