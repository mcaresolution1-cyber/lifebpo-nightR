import { getLead, saveLead } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

export const GET = crmRoute<P>(async ({ actor, params }) => getLead(actor, params.id));

/** Autosave: { version, form, secrets? } (secrets: only fields that were typed). */
export const PUT = crmRoute<P>(async ({ actor, params, body }) => saveLead(actor, params.id, body));
