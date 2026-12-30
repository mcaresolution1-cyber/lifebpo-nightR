import { techSetSuperAdmin } from "@teamhub/core";
import { asObject, techRoute } from "@/lib/api";

/** Makes a member a Super Admin ({ superAdmin: true }) or turns a Super Admin into an Admin ({ superAdmin: false }). */
export const PUT = techRoute<{ slug: string; userId: string }>(async ({ tech, params, body }) =>
  techSetSuperAdmin(tech, params.slug, params.userId, asObject(body).superAdmin === true),
);
