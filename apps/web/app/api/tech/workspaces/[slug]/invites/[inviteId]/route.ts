import { techRevokeSuperAdminInvite } from "@teamhub/core";
import { techRoute } from "@/lib/api";

export const DELETE = techRoute<{ slug: string; inviteId: string }>(async ({ tech, params }) =>
  techRevokeSuperAdminInvite(tech, params.slug, params.inviteId),
);
