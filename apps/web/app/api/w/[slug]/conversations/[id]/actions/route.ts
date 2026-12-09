import { hideConversation, invalid, joinChannel, leaveConversation, markRead, markUnread } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** Body: { action: "join" | "leave" | "hide" | "read" | "unread", seq? } */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const { action, seq } = asObject(body);
  switch (action) {
    case "join":
      return void (await joinChannel(actor, params.id));
    case "leave":
      return void (await leaveConversation(actor, params.id));
    case "hide":
      return void (await hideConversation(actor, params.id));
    case "read":
      return void (await markRead(actor, params.id, Number(seq)));
    case "unread":
      return void (await markUnread(actor, params.id, Number(seq)));
    default:
      throw invalid("Unknown action.");
  }
});
