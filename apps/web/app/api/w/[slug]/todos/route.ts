import { createTodo, listTodos } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const filters = (url: string) => {
  const q = new URL(url).searchParams;
  return {
    scope: q.get("scope") ?? "mine",
    ...(q.get("status") ? { status: q.get("status") } : {}),
    ...(q.get("assigneeId") ? { assigneeId: q.get("assigneeId") } : {}),
  };
};

/** ?scope=mine|<conversationId>&status=&assigneeId= */
export const GET = workspaceRoute(async ({ actor, request }) => listTodos(actor, filters(request.url)));

export const POST = workspaceRoute(async ({ actor, body }) => createTodo(actor, body));
