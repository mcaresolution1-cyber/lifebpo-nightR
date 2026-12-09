import { readScreenshot } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** The image, for a signed link from ./link (one minute, only for the person it was made for). */
export const GET = workspaceRoute<P>(async ({ actor, params, request }) => {
  const u = new URL(request.url);
  const { bytes, type } = await readScreenshot(actor, params.id, u.searchParams.get("exp"), u.searchParams.get("sig"));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": type,
      "cache-control": "private, no-store",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
    },
  });
});
