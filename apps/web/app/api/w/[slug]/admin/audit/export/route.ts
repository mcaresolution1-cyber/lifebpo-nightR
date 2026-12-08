import { auditCsv } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";
import { csvResponse } from "@/lib/csv-response";

export const GET = workspaceRoute(async ({ actor, request }) =>
  csvResponse(
    await auditCsv(actor, Object.fromEntries([...new URL(request.url).searchParams].filter(([, v]) => v !== ""))),
    "audit-log",
  ),
);
