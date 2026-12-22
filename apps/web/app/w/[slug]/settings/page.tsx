import { getNotificationPrefs, listMembers, listMySessions, mailReady, vapidPublicKey } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import type { Metadata } from "next";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { PasswordForm } from "@/components/settings/password-form";
import { SessionsSettings } from "@/components/settings/sessions-settings";
import { ProfileForm } from "@/components/settings/profile-form";
import { RegionSettings, ThemeSettings } from "@/components/settings/region-settings";
import { StatusSettings } from "@/components/settings/status-settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getT } from "@/lib/i18n/server";
import { getSession, requireActor, requireUser } from "@/lib/session";
import { Page, PageHeader } from "@/components/ui/page";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("Profile and preferences") };
}

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  const user = await requireUser();
  const t = await getT();
  const session = await getSession();
  const [hasPassword, prefs, members, me, sessions] = await Promise.all([
    prisma.account.count({ where: { userId: user.id, providerId: "credential" } }).then((n) => n > 0),
    getNotificationPrefs(user.id),
    listMembers(actor),
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } }),
    listMySessions(user.id, session?.session.id ?? ""),
  ]);
  const people = members.filter((m) => m.userId !== user.id).map((m) => ({ userId: m.userId, name: m.name }));
  return (
    <Page size="narrow">
      <PageHeader title={t("Profile and preferences")} />
      <Card>
        <CardHeader>
          <CardTitle>{t("Profile")}</CardTitle>
          <CardDescription>{t("Your name is shown to everyone in your workspaces.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm slug={slug} name={user.name} email={user.email} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("Status")}</CardTitle>
          <CardDescription>{t("Let coworkers know what you're up to. It clears itself when it expires.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <StatusSettings />
        </CardContent>
      </Card>
      <Card id="notifications">
        <CardHeader>
          <CardTitle>{t("Notifications")}</CardTitle>
          <CardDescription>{t("Change alerts for a single chat from the bell in its header.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <NotificationSettings
            initial={prefs}
            people={people}
            pushConfigured={vapidPublicKey() !== null}
            emailConfigured={await mailReady(actor.workspaceId)}
            timezone={me.timezone}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("Appearance")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ThemeSettings />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("Language and region")}</CardTitle>
        </CardHeader>
        <CardContent>
          <RegionSettings slug={slug} timezone={me.timezone} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("Password")}</CardTitle>
          <CardDescription>
            {hasPassword
              ? t("Changing your password signs you out on other devices.")
              : t("You sign in with Google, so there is no password to change.")}
          </CardDescription>
        </CardHeader>
        {hasPassword ? (
          <CardContent>
            <PasswordForm />
          </CardContent>
        ) : null}
      </Card>
      <Card id="devices">
        <CardHeader>
          <CardTitle>{t("Signed-in devices")}</CardTitle>
          <CardDescription>{t("Sign out of a device you no longer use, or that isn't yours.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SessionsSettings slug={slug} initial={sessions} />
        </CardContent>
      </Card>
    </Page>
  );
}
