import { leadsCsv } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";
import { csvResponse } from "@/lib/csv-response";

/** ?pii=1 includes personal data for leads the caller may see unmasked. */
export const GET = workspaceRoute(async ({ actor, request }) =>
  csvResponse(await leadsCsv(actor, { includePii: new URL(request.url).searchParams.get("pii") === "1" }), "leads"),
);
