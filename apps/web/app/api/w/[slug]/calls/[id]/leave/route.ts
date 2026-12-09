import { leaveCall } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => leaveCall(actor, params.id));
