import { myWorkflowRequests, myWorkflowTasks, submitWorkflowRequest } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** ?view=mine (my processes) | tasks (waiting for me) | done (decided by me) */
export const GET = workspaceRoute(async ({ actor, request }) => {
  const view = new URL(request.url).searchParams.get("view");
  if (view === "tasks") return myWorkflowTasks(actor);
  if (view === "done") return myWorkflowTasks(actor, { done: true });
  return myWorkflowRequests(actor);
});

/** { templateId, answers } */
export const POST = workspaceRoute(async ({ actor, body }) => {
  const b = asObject(body);
  return submitWorkflowRequest(actor, String(b.templateId ?? ""), b.answers);
});
