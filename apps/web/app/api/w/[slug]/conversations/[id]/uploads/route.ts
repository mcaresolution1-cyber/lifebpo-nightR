import { Readable } from "node:stream";
import { uploadAttachment } from "@teamhub/core";
import { invalid } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/**
 * Upload one file as the raw request body (streamed to storage, never buffered in memory).
 * Headers: x-file-name (URI-encoded), content-type.
 */
export const POST = workspaceRoute<{ slug: string; id: string }>(
  async ({ actor, params, request }) => {
    if (!request.body) throw invalid("The file is empty.");
    let name = request.headers.get("x-file-name") ?? "file";
    try {
      name = decodeURIComponent(name);
    } catch {
      // keep the raw header value
    }
    return uploadAttachment(actor, {
      conversationId: params.id,
      name,
      mime: request.headers.get("content-type"),
      body: Readable.fromWeb(request.body as import("node:stream/web").ReadableStream),
    });
  },
  { rawBody: true },
);
