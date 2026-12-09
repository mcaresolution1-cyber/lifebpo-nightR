import { Readable } from "node:stream";
import { invalid, uploadScreenshot } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** One screenshot as the raw body (JPEG/WebP/PNG, at most 2 MB); refused unless capture is allowed right now. */
export const POST = workspaceRoute(
  async ({ actor, request }) => {
    if (!request.body) throw invalid("The screenshot is empty.");
    return uploadScreenshot(actor, Readable.fromWeb(request.body as import("node:stream/web").ReadableStream), {
      surface: request.headers.get("x-capture-surface"),
    });
  },
  { rawBody: true },
);
