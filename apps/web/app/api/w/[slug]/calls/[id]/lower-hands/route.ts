import { lowerAllHands } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Host: lowers every raised hand. */
export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => lowerAllHands(actor, params.id));
