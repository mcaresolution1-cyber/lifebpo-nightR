import { inviteAgencyMember } from "@teamhub/core";
import { emailAgencyInvite } from "@/lib/agency-mail";
import { workspaceRoute } from "@/lib/api";
import { env } from "@/lib/env";

type P = { slug: string; agencyId: string };

/** Body: { email, manager } — invites someone into the agency's portal and emails the link from the agency's name. */
export const POST = workspaceRoute<P>(async ({ actor, params, body }) => {
  const invite = await inviteAgencyMember(actor, params.agencyId, body);
  const link = `${env.appUrl}/a/${invite.agency.slug}/invite/${invite.token}`;
  const emailed = await emailAgencyInvite(actor, invite.agency, invite.email, link);
  return { email: invite.email, link, emailed };
});
