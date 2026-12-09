import { checkIn, checkOut, invalid, myShift, setBreak } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => myShift(actor));

/** { action: "check_in" | "check_out" | "break_start" | "break_end" } */
export const POST = workspaceRoute(async ({ actor, body }) => {
  switch (asObject(body).action) {
    case "check_in":
      return checkIn(actor);
    case "check_out":
      return checkOut(actor);
    case "break_start":
      return setBreak(actor, true);
    case "break_end":
      return setBreak(actor, false);
    default:
      throw invalid("Unknown attendance action.");
  }
});
