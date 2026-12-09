import { exportLeadPdf } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const GET = crmRoute<{ slug: string; id: string }>(async ({ actor, params }) => {
  const { filename, pdf } = await exportLeadPdf(actor, params.id);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
    },
  });
});
