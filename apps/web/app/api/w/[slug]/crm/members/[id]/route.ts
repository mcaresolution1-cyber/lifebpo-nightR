import { invalid, regenerateCrmCode, setCrmMemberStatus, updateCrmMember } from "@teamhub/core";
import { asObject } from "@/lib/api";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** { role?, teamId?, leaderId? } or { status: "SUSPENDED" | "ACTIVE" | "REVOKED" }. */
export const PATCH = crmRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body);
  if (input.status !== undefined) {
    if (input.status !== "SUSPENDED" && input.status !== "ACTIVE" && input.status !== "REVOKED") throw invalid("Unknown status.");
    return setCrmMemberStatus(actor, params.id, input.status);
  }
  return updateCrmMember(actor, params.id, input);
});

/** New access code (also unlocks a locked account and resets the PIN). */
export const POST = crmRoute<P>(async ({ actor, params }) => regenerateCrmCode(actor, params.id));
