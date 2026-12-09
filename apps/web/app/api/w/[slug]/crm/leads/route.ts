import { createLead, listLeads } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

/** ?view=all|closed|queue|mine&q=&status=&closerId=&writerId=&from=&to=&cursor= */
export const GET = crmRoute(async ({ actor, request }) =>
  listLeads(actor, Object.fromEntries(new URL(request.url).searchParams)),
);

/** Opens a new application (the Lead ID is created now). */
export const POST = crmRoute(async ({ actor }) => createLead(actor));
