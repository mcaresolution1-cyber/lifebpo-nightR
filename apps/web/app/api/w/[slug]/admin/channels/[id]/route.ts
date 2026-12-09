import { setChannelArchived } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { archived: boolean } */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => {
  const { archived } = asObject(body);
  await setChannelArchived(actor, params.id, archived === true);
});
