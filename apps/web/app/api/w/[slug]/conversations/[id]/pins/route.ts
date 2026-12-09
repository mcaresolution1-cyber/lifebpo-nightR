import { listPinnedMessages } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) =>
  listPinnedMessages(actor, params.id),
);
