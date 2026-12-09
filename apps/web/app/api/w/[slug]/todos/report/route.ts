import { todoReportCsv } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** CSV download of a to-do list: ?scope=mine|<conversationId>&status= */
export const GET = workspaceRoute(async ({ actor, request }) => {
  const q = new URL(request.url).searchParams;
  const csv = await todoReportCsv(actor, {
    scope: q.get("scope") ?? "mine",
    ...(q.get("status") ? { status: q.get("status") } : {}),
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="todos-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
});
