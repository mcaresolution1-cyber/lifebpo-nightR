import { attendanceBoard } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

const q = (request: Request) => new URL(request.url).searchParams;

/** ?day=YYYY-MM-DD&teamId= */
export const GET = workspaceRoute(async ({ actor, request }) =>
  attendanceBoard(actor, { day: q(request).get("day") || undefined, teamId: q(request).get("teamId") || null }),
);
