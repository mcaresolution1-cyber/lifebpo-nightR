import { crmOverview } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const GET = crmRoute(async ({ actor }) => crmOverview(actor));
