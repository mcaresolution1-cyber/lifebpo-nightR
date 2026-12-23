import { revokeAgencyInvite } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; agencyId: string; inviteId: string };

export const DELETE = workspaceRoute<P>(async ({ actor, params }) => revokeAgencyInvite(actor, params.agencyId, params.inviteId));
