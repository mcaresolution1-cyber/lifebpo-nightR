import { deleteCarrier, saveCarrier } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

export const PATCH = crmRoute<P>(async ({ actor, params, body }) => saveCarrier(actor, body, params.id));

/** Admins: remove a carrier company with its products (refused while any application uses one). */
export const DELETE = crmRoute<P>(async ({ actor, params }) => deleteCarrier(actor, params.id));
