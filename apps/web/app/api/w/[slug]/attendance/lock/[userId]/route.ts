import { overrideShiftLock } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** { action: "extend", minutes: 30 | 60 | 120 | 240 } or { action: "release" }: HR, Admins and the Owner (audited). */
export const POST = workspaceRoute<{ slug: string; userId: string }>(async ({ actor, params, body }) =>
  overrideShiftLock(actor, params.userId, body),
);
