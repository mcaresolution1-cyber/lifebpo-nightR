import { getWorkspaceEmail, saveWorkspaceEmail } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** The workspace's email choices (Admin console → Email). The mail server itself is set in the Tech panel. */
export const GET = workspaceRoute(async ({ actor }) => getWorkspaceEmail(actor));
export const PUT = workspaceRoute(async ({ actor, body }) => saveWorkspaceEmail(actor, body));
