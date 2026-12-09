import { previewImport } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body: { csv } — checks each row without inviting anyone. */
export const POST = workspaceRoute(async ({ actor, body }) => ({ rows: await previewImport(actor, asObject(body).csv) }));
