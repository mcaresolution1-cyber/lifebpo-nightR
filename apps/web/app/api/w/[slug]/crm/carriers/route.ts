import { listCarriers, saveCarrier } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

/** ?all=1 includes inactive carriers and plans (admins). */
export const GET = crmRoute(async ({ actor, request }) =>
  listCarriers(actor, { includeInactive: new URL(request.url).searchParams.get("all") === "1" }),
);

export const POST = crmRoute(async ({ actor, body }) => saveCarrier(actor, body));
