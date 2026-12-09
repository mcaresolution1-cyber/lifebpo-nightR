import { recordActivityTick } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { activeSeconds, idleSeconds, idle, sharing, idleSource } about once a minute while capture runs. */
export const POST = workspaceRoute(async ({ actor, body }) => recordActivityTick(actor, body));
