import { deleteBot, updateBot } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Any of { name, description, active, outgoingUrl, events, channelIds }. */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => updateBot(actor, params.id, body));
export const DELETE = workspaceRoute<P>(async ({ actor, params }) => deleteBot(actor, params.id));
