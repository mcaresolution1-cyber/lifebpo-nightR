import "server-only";
import type { AgencyBrand } from "@teamhub/core";
import { mailReady, sendMail, simpleHtml } from "./mailer";

/** The agency's invite, sent under the agency's name: its people never see the company's own branding. */
export async function emailAgencyInvite(
  actor: { workspaceId: string; userId: string },
  agency: AgencyBrand,
  to: string,
  link: string,
): Promise<boolean> {
  if (!(await mailReady(actor.workspaceId))) return false;
  try {
    const { delivered } = await sendMail(
      {
        to,
        fromName: agency.name,
        subject: `Your ${agency.name} CRM portal`,
        text: `You have been invited to the ${agency.name} CRM portal.\n\nCreate your account: ${link}\n\nThis link expires in 7 days. Sign in with this email address.`,
        html: simpleHtml(
          `Welcome to ${agency.name}`,
          `You have been invited to the ${agency.name} CRM portal. Create your account with this email address; the link expires in 7 days.`,
          { label: "Create my account", url: link },
        ),
      },
      { workspaceId: actor.workspaceId, kind: "invite", createdById: actor.userId },
    );
    return delivered;
  } catch (e) {
    console.error("Agency invite email failed", e);
    return false;
  }
}
