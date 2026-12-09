import { getNoteVersion } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute<{ slug: string; id: string; versionId: string }>(async ({ actor, params }) =>
  getNoteVersion(actor, params.id, params.versionId),
);
