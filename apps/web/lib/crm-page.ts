import "server-only";
import { crmGate } from "@teamhub/core";
import type { CrmRoleName as CrmRole } from "@teamhub/core/crm-types";
import { notFound } from "next/navigation";
import { getSession, requireActor } from "./session";

/** For CRM pages: the caller's CRM role, or a 404 when this page is not for them (the layout already checked the lock). */
export async function crmPage(slug: string, roles?: CrmRole[]) {
  const [actor, session] = await Promise.all([requireActor(slug), getSession()]);
  const gate = await crmGate(actor, session!.session.id);
  if (gate.state !== "open" || !gate.role || (roles && !roles.includes(gate.role))) notFound();
  return { actor, role: gate.role };
}
