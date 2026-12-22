import { deleteMailSettings, getMailSettings, saveMailSettings } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** The workspace's mail server (Admin console → Email). The password is never sent back. */
export const GET = workspaceRoute(async ({ actor }) => getMailSettings(actor));
export const PUT = workspaceRoute(async ({ actor, body }) => saveMailSettings(actor, body));
export const DELETE = workspaceRoute(async ({ actor }) => deleteMailSettings(actor));
