import { crmRoute } from "@/lib/crm";

/** Keeps the CRM unlocked while the person is active on a page that makes no other requests. */
export const POST = crmRoute(async () => ({ ok: true }));
