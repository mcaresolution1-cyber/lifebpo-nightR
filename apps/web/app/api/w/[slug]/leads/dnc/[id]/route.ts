import { removeDnc } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const DELETE = workspaceRoute<P>(async ({ actor, params }) => removeDnc(actor, params.id));
