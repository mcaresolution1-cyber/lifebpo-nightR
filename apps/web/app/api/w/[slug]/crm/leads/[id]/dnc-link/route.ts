import { dncLink } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const GET = crmRoute<{ slug: string; id: string }>(async ({ actor, params }) => dncLink(actor, params.id));
