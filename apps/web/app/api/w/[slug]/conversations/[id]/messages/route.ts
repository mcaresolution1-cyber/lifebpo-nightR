import { listMessages, sendMessage } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

const num = (v: string | null) => (v === null || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

/** ?before=<seq> pages back; ?after=<seq> catches up. */
export const GET = workspaceRoute<P>(async ({ actor, params, request }) => {
  const q = new URL(request.url).searchParams;
  return listMessages(actor, params.id, {
    beforeSeq: num(q.get("before")),
    afterSeq: num(q.get("after")),
    limit: num(q.get("limit")),
  });
});

/** HTTP fallback for sending while the socket is unavailable. Body: { clientMsgId, body } */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body);
  return sendMessage(actor, {
    conversationId: params.id,
    clientMsgId: String(input.clientMsgId ?? ""),
    body: String(input.body ?? ""),
  });
});
