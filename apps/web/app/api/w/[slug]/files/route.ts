import { type FileKind, listFiles } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const KINDS = ["all", "images", "documents", "media", "other"];

/** ?conversation=&kind=&q=&pinned=1&before=<attachmentId> */
export const GET = workspaceRoute<{ slug: string }>(async ({ actor, request }) => {
  const q = new URL(request.url).searchParams;
  const kind = q.get("kind") ?? "all";
  return listFiles(actor, {
    conversationId: q.get("conversation") || undefined,
    kind: (KINDS.includes(kind) ? kind : "all") as FileKind,
    q: q.get("q") ?? undefined,
    pinned: q.get("pinned") === "1",
    before: q.get("before") ?? undefined,
  });
});
