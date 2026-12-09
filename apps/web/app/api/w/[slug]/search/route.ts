import { listFiles, searchChannels, searchMessages, searchPeople } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const num = (v: string | null) => (v && !Number.isNaN(Number(v)) ? Number(v) : undefined);

/**
 * ?q=&type=messages|people|channels|files
 * Message filters: conversation, sender, from=YYYY-MM-DD, to=YYYY-MM-DD, offset.
 */
export const GET = workspaceRoute<{ slug: string }>(async ({ actor, request }) => {
  const q = new URL(request.url).searchParams;
  const text = (q.get("q") ?? "").slice(0, 200);
  switch (q.get("type")) {
    case "people":
      return searchPeople(actor, text, 20);
    case "channels":
      return searchChannels(actor, text, 20);
    case "files":
      return text.trim()
        ? listFiles(actor, { q: text, conversationId: q.get("conversation") || undefined })
        : { items: [], nextCursor: null };
    default:
      return searchMessages(actor, {
        text,
        conversationId: q.get("conversation") || undefined,
        senderId: q.get("sender") || undefined,
        from: q.get("from") || undefined,
        to: q.get("to") || undefined,
        offset: num(q.get("offset")),
      });
  }
});
