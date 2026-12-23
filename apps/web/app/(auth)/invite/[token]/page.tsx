import { findUsableInvite } from "@teamhub/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { InviteView } from "@/components/auth/invite-view";

export const metadata: Metadata = { title: "Join your team" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findUsableInvite(token);
  // A partner agency's invite opens on the agency's branded pages.
  if (invite?.agency) redirect(`/a/${invite.agency.slug}/invite/${token}`);
  return <InviteView token={token} invite={invite} />;
}
