import { createLead, listLeads } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const q = (request: Request) => new URL(request.url).searchParams;

/** ?stage=&assigneeId=&campaignId=&q=&all=1 */
export const GET = workspaceRoute(async ({ actor, request }) => {
  const s = q(request);
  const get = (k: string) => s.get(k) || undefined;
  return listLeads(actor, {
    stage: get("stage"),
    assigneeId: get("assigneeId"),
    campaignId: get("campaignId"),
    q: get("q"),
    all: s.get("all") === "1",
  });
});

export const POST = workspaceRoute(async ({ actor, body }) => createLead(actor, body));
