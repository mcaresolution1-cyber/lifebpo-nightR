import { Readable } from "node:stream";
import { openAttachment } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Streams a file after an access check. ?variant=thumb for the preview, ?download=1 to force a download. */
export const GET = workspaceRoute<{ slug: string; id: string }>(async ({ actor, params, request }) => {
  const q = new URL(request.url).searchParams;
  const file = await openAttachment(actor, params.id, q.get("variant") === "thumb" ? "thumb" : "original", {
    download: q.get("download") === "1",
  });
  const inline = file.inline && q.get("download") !== "1";
  const encoded = encodeURIComponent(file.name);
  return new Response(Readable.toWeb(file.body) as ReadableStream, {
    headers: {
      "content-type": file.mime,
      ...(file.size ? { "content-length": String(file.size) } : {}),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; img-src 'self'; sandbox",
      "cache-control": "private, max-age=3600",
    },
  });
});
