import { updateMemberProfile } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body: { location?, extension?, joinedOn? } */
export const PATCH = workspaceRoute<{ slug: string; userId: string }>(async ({ actor, params, body }) =>
  updateMemberProfile(actor, params.userId, body),
);
