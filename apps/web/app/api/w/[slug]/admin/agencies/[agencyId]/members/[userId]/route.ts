import { updateAgencyMember } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; agencyId: string; userId: string };

/** Body: { manager?: boolean, active?: boolean } */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) =>
  updateAgencyMember(actor, params.agencyId, params.userId, body),
);
