import { declineCall } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const POST = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params }) => declineCall(actor, params.id));
