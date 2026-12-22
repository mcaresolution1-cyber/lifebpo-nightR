import { listHrEmails, sendHrEmail } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** HR emails sent from the app, with delivery counts. */
export const GET = workspaceRoute(async ({ actor }) => listHrEmails(actor));
/** Body: { everyone?: boolean, userIds?: string[], teamIds?: string[], subject: string, body: string } */
export const POST = workspaceRoute(async ({ actor, body }) => sendHrEmail(actor, body));
