import { listFavorites } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute<{ slug: string }>(async ({ actor }) => listFavorites(actor));
