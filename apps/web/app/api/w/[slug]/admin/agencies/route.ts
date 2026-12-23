import { listAgencies, saveAgency } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Partner agencies (Admin console → Agencies). */
export const GET = workspaceRoute(async ({ actor }) => ({ agencies: await listAgencies(actor) }));
/** Body: { name, slug, color, tagline, emailDomains: string[], active } */
export const POST = workspaceRoute(async ({ actor, body }) => saveAgency(actor, null, body));
