import { exportLeadsCsv } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

/** { ids, includeSensitive? } → CSV download (POST, so lead IDs never go into a URL). */
export const POST = crmRoute(async ({ actor, body }) => {
  const { filename, csv } = await exportLeadsCsv(actor, body);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
    },
  });
});
