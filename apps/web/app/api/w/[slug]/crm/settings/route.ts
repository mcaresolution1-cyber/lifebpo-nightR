import { assertCrmAdmin, crmSettings, toSettingsDTO, updateCrmSettings } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

export const GET = crmRoute(async ({ actor }) => {
  assertCrmAdmin(actor);
  return toSettingsDTO(await crmSettings(actor.workspaceId));
});

export const PATCH = crmRoute(async ({ actor, body }) => updateCrmSettings(actor, body));
