import { saveCarrier } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const PATCH = crmRoute<{ slug: string; id: string }>(async ({ actor, params, body }) =>
  saveCarrier(actor, body, params.id),
);
