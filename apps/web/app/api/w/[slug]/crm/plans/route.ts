import { savePlan } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const POST = crmRoute(async ({ actor, body }) => savePlan(actor, body));
