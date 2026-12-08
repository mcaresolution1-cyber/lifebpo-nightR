import { createPoll } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body: { clientMsgId, question, options[], multi?, anonymous?, closesAt? } */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  createPoll(actor, params.id, body),
);
