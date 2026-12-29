import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/components/brand";
import { getT } from "@/lib/i18n/server";
import { requireActor } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("Help") };
}

export default async function HelpPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireActor(slug);
  const t = await getT();
  return (
    <Page size="narrow" className="text-sm leading-6">
      <PageHeader title={t("Help")} />
      <section>
        <h3 className="font-semibold">{t("Signing in")}</h3>
        <p>
          {t(
            "{app} accepts company email addresses only, and accounts are created from invite links. If your invite expired, ask your manager or an admin to send a new one. Use “Forgot password?” on the sign-in page to reset your password; resetting signs you out on every other device.",
            { app: APP_NAME },
          )}
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Roles")}</h3>
        <p>
          {t(
            "Roles (Super Admin, Admin, Head of Department, Manager, Team Lead, Agent, Guest) decide what you can do. Job titles such as Closer or Verifier are labels only and do not change permissions.",
          )}
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Inviting people")}</h3>
        <p>
          {t(
            "Super Admins, Admins, Heads of Department and Managers can invite colleagues to roles below their own. Invite links expire after 7 days and can be revoked from Members and invites.",
          )}
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Notifications")}</h3>
        <p>
          {t(
            "Choose sounds, desktop and push alerts, a Do Not Disturb schedule and email digests in Profile and preferences. Use the bell in a chat's header to mute it or hear only about mentions. Pause everything for a while from the menu under your name.",
          )}{" "}
          <Link className="text-primary hover:underline" href={`/w/${slug}/settings#notifications`}>
            {t("Notification settings")}
          </Link>
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Install the app")}</h3>
        <p>
          {t(
            "In Chrome or Edge, choose Install from the address bar or browser menu. On iPhone, open the Share menu and choose Add to Home Screen. The installed app opens in its own window and can show notifications when closed.",
          )}
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Keyboard shortcuts")}</h3>
        <p>{t("Press Ctrl / (⌘ / on Mac) or ? to see every shortcut.")}</p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Trouble connecting?")}</h3>
        <p>
          {t("If messages are slow or not sending, run the connection check and share its report with your admin.")}{" "}
          <Link className="text-primary hover:underline" href={`/w/${slug}/connection`}>
            {t("Connection check")}
          </Link>
        </p>
      </section>
      <section>
        <h3 className="font-semibold">{t("Getting help")}</h3>
        <p>{t("Contact your workspace admin for account or access problems.")}</p>
      </section>
    </Page>
  );
}
