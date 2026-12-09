import { createReminder, listReminders } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => listReminders(actor));
/** Body: { text, at, repeat?, conversationId?, messageId? } */
export const POST = workspaceRoute(async ({ actor, body }) => createReminder(actor, body));
