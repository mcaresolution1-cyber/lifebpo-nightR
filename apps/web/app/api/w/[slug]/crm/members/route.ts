import { grantCrmAccess, listCrmMembers } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const GET = crmRoute(async ({ actor }) => listCrmMembers(actor));

/** { userId, role, teamId?, leaderId? } → { code, expiresAt } (the code is shown once). */
export const POST = crmRoute(async ({ actor, body }) => grantCrmAccess(actor, body));
