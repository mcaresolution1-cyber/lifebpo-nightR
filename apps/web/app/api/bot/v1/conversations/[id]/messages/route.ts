import { authenticateBot, botPostMessage, botReadMessages } from "@teamhub/core";
import { integrationRoute } from "@/lib/api";

type P = { id: string };

/** Latest messages, oldest first (?limit=1–100, default 20). */
export const GET = integrationRoute<P>(async ({ params, request }) => {
  const s = await authenticateBot(request.headers.get("authorization"));
  const limit = Number(new URL(request.url).searchParams.get("limit") ?? 20);
  return { messages: await botReadMessages(s, params.id, limit) };
});

/** { text, threadId?, clientMsgId? } — clientMsgId makes retries safe. */
export const POST = integrationRoute<P>(async ({ params, request, body }) => {
  const s = await authenticateBot(request.headers.get("authorization"));
  const m = await botPostMessage(s, params.id, body);
  return { id: m.id, seq: m.seq, createdAt: m.createdAt };
});
