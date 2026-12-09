import { listAuditEvents } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** ?action=&actorId=&from=&to=&before= */
export const GET = workspaceRoute(async ({ actor, request }) =>
  listAuditEvents(actor, Object.fromEntries([...new URL(request.url).searchParams].filter(([, v]) => v !== ""))),
);
