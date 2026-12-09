import { consentStatus } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => consentStatus(actor));
