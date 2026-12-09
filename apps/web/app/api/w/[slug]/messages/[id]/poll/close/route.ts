import { closePoll } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => closePoll(actor, params.id));
