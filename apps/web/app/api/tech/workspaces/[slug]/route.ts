import { techDeleteWorkspace, techWorkspaceDetail } from "@teamhub/core";
import { asObject, techRoute } from "@/lib/api";

export const GET = techRoute<{ slug: string }>(async ({ tech, params }) => techWorkspaceDetail(tech, params.slug));

/** Deletes the workspace and everything in it; the body's `confirm` must be the workspace URL (its slug). */
export const DELETE = techRoute<{ slug: string }>(async ({ tech, params, body }) =>
  techDeleteWorkspace(tech, params.slug, String(asObject(body).confirm ?? "")),
);
