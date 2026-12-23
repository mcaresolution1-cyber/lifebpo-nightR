import { findUsableInvite } from "@teamhub/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InviteView } from "@/components/auth/invite-view";

export const metadata: Metadata = { title: "Join your team" };

/** A partner agency's invite, on the agency's branded pages. */
export default async function AgencyInvitePage({ params }: { params: Promise<{ agency: string; token: string }> }) {
  const { agency, token } = await params;
  const invite = await findUsableInvite(token);
  if (invite && !invite.agency) redirect(`/invite/${token}`);
  if (invite?.agency && invite.agency.slug !== agency) redirect(`/a/${invite.agency.slug}/invite/${token}`);
  return <InviteView token={token} invite={invite} />;
}
