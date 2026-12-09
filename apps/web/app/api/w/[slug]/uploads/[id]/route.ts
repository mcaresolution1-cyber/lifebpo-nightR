import { discardUpload } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Removes one of my uploads that has not been sent. */
export const DELETE = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => {
  await discardUpload(actor, params.id);
});
