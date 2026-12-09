import { grantScreenshots } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

/** The screenshots a grant of mine covers (times only). */
export const GET = workspaceRoute<P>(async ({ actor, params }) => grantScreenshots(actor, params.id));
