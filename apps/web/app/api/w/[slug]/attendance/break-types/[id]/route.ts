import { archiveBreakType, saveBreakType } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => saveBreakType(actor, params.id, body));
export const DELETE = workspaceRoute<P>(async ({ actor, params }) => archiveBreakType(actor, params.id));
