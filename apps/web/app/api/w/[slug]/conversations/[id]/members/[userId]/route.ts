import { removeChannelMember, setChannelAdmin } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string; userId: string };

/** Body: { admin: boolean } */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => {
  await setChannelAdmin(actor, params.id, params.userId, asObject(body).admin === true);
});

export const DELETE = workspaceRoute<P>(async ({ actor, params }) => {
  await removeChannelMember(actor, params.id, params.userId);
});
