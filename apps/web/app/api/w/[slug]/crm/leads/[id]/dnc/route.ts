import { Readable } from "node:stream";
import { invalid, readDnc, uploadDnc } from "@teamhub/core";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** The screenshot, for a signed link from /dnc-link (expires in a minute; only for the person it was made for). */
export const GET = crmRoute<P>(async ({ actor, params, request }) => {
  const u = new URL(request.url);
  const { bytes, type } = await readDnc(actor, params.id, u.searchParams.get("exp"), u.searchParams.get("sig"));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": type,
      "cache-control": "private, no-store",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
    },
  });
});

/** Upload as the raw body (PNG, JPG or WebP, at most 5 MB). */
export const POST = crmRoute<P>(
  async ({ actor, params, request }) => {
    if (!request.body) throw invalid("The file is empty.");
    return uploadDnc(actor, params.id, Readable.fromWeb(request.body as import("node:stream/web").ReadableStream));
  },
  { rawBody: true },
);
