import { listMessages, type SendMessagePayload, sendMessage } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

const num = (v: string | null) => (v === null || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

/** ?before=<seq> pages back; ?after=<seq> pages forward; ?around=<messageId> loads a window around a message. */
export const GET = workspaceRoute<P>(async ({ actor, params, request }) => {
  const q = new URL(request.url).searchParams;
  return listMessages(actor, params.id, {
    beforeSeq: num(q.get("before")),
    afterSeq: num(q.get("after")),
    aroundId: q.get("around") ?? undefined,
    limit: num(q.get("limit")),
  });
});

/** Send (also the HTTP fallback while the socket is unavailable). Body: SendMessagePayload without conversationId. */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body) as Partial<SendMessagePayload>;
  return sendMessage(actor, { ...input, conversationId: params.id, clientMsgId: String(input.clientMsgId ?? "") });
});
