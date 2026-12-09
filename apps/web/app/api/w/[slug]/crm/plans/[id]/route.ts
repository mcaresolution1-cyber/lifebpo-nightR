import { savePlan } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const PATCH = crmRoute<{ slug: string; id: string }>(async ({ actor, params, body }) => savePlan(actor, body, params.id));
