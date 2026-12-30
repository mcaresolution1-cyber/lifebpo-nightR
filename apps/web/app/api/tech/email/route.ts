import { deletePlatformMailSettings, getPlatformMailSettings, savePlatformMailSettings } from "@teamhub/core";
import { techRoute } from "@/lib/api";

/** The one mail server every workspace sends through. The password is never sent back. */
export const GET = techRoute(async ({ tech }) => getPlatformMailSettings(tech));
export const PUT = techRoute(async ({ tech, body }) => savePlatformMailSettings(tech, body));
export const DELETE = techRoute(async ({ tech }) => deletePlatformMailSettings(tech));
