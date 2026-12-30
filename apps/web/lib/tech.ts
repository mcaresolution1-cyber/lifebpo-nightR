import "server-only";
import { type SuperAdminInvite, sendMail, simpleHtml } from "@teamhub/core";
import { env } from "./env";

/** The invite link and whether it was emailed (the Tech panel shows the link either way, once). */
export async function deliverSuperAdminInvite(invite: SuperAdminInvite, workspaceName: string, workspaceId: string) {
  const link = `${env.appUrl}/invite/${invite.token}`;
  let emailed = false;
  try {
    ({ delivered: emailed } = await sendMail(
      {
        to: invite.email,
        subject: `You are the Super Admin of ${workspaceName} on ${env.appName}`,
        text: `You have been made a Super Admin of ${workspaceName} on ${env.appName}.\n\nCreate your account: ${link}\n\nThis link expires in 7 days.`,
        html: simpleHtml(
          `Super Admin of ${workspaceName}`,
          `You have been made a Super Admin of ${workspaceName}. Create your account with the link below; it expires in 7 days.`,
          { label: "Accept invite", url: link },
        ),
      },
      { workspaceId, kind: "invite" },
    ));
  } catch (e) {
    console.error("Super Admin invite email failed", e);
  }
  return { email: invite.email, link, emailed, expiresAt: invite.expiresAt.toISOString() };
}
