import { type Actor, can } from "@teamhub/core";

export interface AdminSection {
  slug: string;
  label: string;
}

/** Admin console sections the actor may open, in menu order. */
export function adminSections(actor: Actor): AdminSection[] {
  const s: AdminSection[] = [];
  if (can(actor, "member.manage") || can(actor, "member.invite")) s.push({ slug: "members", label: "Members and invites" });
  if (can(actor, "member.manage")) s.push({ slug: "teams", label: "Teams" });
  if (can(actor, "channel.manage.any")) s.push({ slug: "channels", label: "Channels and groups" });
  if (can(actor, "headcount.view")) s.push({ slug: "headcount", label: "Headcount" });
  if (can(actor, "permissions.manage") || can(actor, "audit.view")) s.push({ slug: "permissions", label: "Permissions" });
  if (can(actor, "analytics.view")) s.push({ slug: "analytics", label: "Analytics" });
  if (can(actor, "audit.view")) s.push({ slug: "audit", label: "Audit log" });
  if (can(actor, "workspace.manage")) s.push({ slug: "workflows", label: "Workflows" });
  if (can(actor, "workspace.manage")) s.push({ slug: "integrations", label: "Integrations" });
  if (can(actor, "workspace.manage")) s.push({ slug: "security", label: "Security" });
  if (can(actor, "workspace.manage")) s.push({ slug: "email", label: "Email" });
  if (can(actor, "workspace.manage")) s.push({ slug: "agencies", label: "Agencies" });
  if (can(actor, "email.send")) s.push({ slug: "send-email", label: "Send email" });
  // The Tech Administration is not a member, so it cannot take a seat in the invitation-only CRM.
  if (actor.role === "OWNER" && !actor.tech) s.push({ slug: "crm", label: "Closer CRM" });
  if (actor.role === "OWNER") s.push({ slug: "workspace", label: "Workspace" });
  return s;
}
