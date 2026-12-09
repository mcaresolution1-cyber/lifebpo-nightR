import { availableCommands, createTodo, runSlashCommand, setConversationNotify, setCustomStatus } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const FOREVER = "2100-01-01T00:00:00.000Z";

/** Commands for the composer's suggestions. */
export const GET = workspaceRoute(async ({ actor }) => availableCommands(actor));

/** { conversationId, text: "/command args", threadId? } → { ephemeral, messageId } */
export const POST = workspaceRoute(async ({ actor, body }) =>
  runSlashCommand(actor, body, {
    todo: (a, conversationId, title) => createTodo(a, { conversationId, title }),
    status: (a, text) => setCustomStatus(a, text ? { emoji: null, text: text.slice(0, 100), expiresAt: null } : null),
    mute: (a, conversationId, muted) => setConversationNotify(a, conversationId, { mutedUntil: muted ? FOREVER : null }),
  }),
);
