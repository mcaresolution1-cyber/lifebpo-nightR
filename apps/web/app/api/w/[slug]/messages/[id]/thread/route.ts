import { listThread, markThreadRead } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => listThread(actor, params.id));

/** Marks the thread read. */
export const POST = workspaceRoute<P>(async ({ actor, params }) => {
  await markThreadRead(actor, params.id);
});
