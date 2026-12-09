import { setFavorite } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { on } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) => {
  await setFavorite(actor, params.id, asObject(body).on !== false);
});
