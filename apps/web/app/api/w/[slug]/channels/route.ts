import { listJoinableChannels } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Public channels the caller has not joined yet. */
export const GET = workspaceRoute(async ({ actor }) => listJoinableChannels(actor));
