import { setMessagePinned } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { pinned } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  setMessagePinned(actor, params.id, asObject(body).pinned !== false),
);
