import { assertNotShiftLocked, checkIn, checkOut, invalid, myShift, setBreak } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

// Still open behind the post-shift lock, so people can see their shift and check out.
export const GET = workspaceRoute(async ({ actor }) => myShift(actor), { allowWhenLocked: true });

/** { action: "check_in" | "check_out" | "break_start" | "break_end", breakTypeId? } */
export const POST = workspaceRoute(
  async ({ actor, body }) => {
    const b = asObject(body);
    // Behind the post-shift lock only checking out works.
    if (b.action !== "check_out") await assertNotShiftLocked(actor);
    switch (b.action) {
      case "check_in":
        return checkIn(actor);
      case "check_out":
        return checkOut(actor);
      case "break_start":
        return setBreak(actor, true, new Date(), typeof b.breakTypeId === "string" ? b.breakTypeId : null);
      case "break_end":
        return setBreak(actor, false);
      default:
        throw invalid("Unknown attendance action.");
    }
  },
  { allowWhenLocked: true },
);
