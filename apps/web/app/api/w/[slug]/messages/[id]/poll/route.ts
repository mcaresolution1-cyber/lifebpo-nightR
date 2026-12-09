import { votePoll } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { optionIds: string[] } — replaces my votes; an empty list withdraws them. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  votePoll(actor, params.id, asObject(body).optionIds),
);
