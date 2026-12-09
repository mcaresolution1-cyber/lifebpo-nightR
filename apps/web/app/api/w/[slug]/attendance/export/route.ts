import { attendanceCsv } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";
import { csvResponse } from "@/lib/csv-response";

const q = (request: Request) => new URL(request.url).searchParams;

/** ?from=&to=&teamId= */
export const GET = workspaceRoute(async ({ actor, request }) =>
  csvResponse(
    await attendanceCsv(actor, {
      from: q(request).get("from"),
      to: q(request).get("to"),
      teamId: q(request).get("teamId") || null,
    }),
    "attendance",
  ),
);
