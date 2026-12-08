import { getNotificationPrefs, listMembers, mailConfigured, vapidPublicKey } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import type { Metadata } from "next";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { PasswordForm } from "@/components/settings/password-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { RegionSettings, ThemeSettings } from "@/components/settings/region-settings";
import { StatusSettings } from "@/components/settings/status-settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getT } from "@/lib/i18n/server";
import { requireActor, requireUser } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("Profile and preferences") };
}

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const actor = await requireActor(slug);
  const user = await requireUser();
  const t = await getT();
  const [hasPassword, prefs, members, me] = await Promise.all([
    prisma.account.count({ where: { userId: user.id, providerId: "credential" } }).then((n) => n > 0),
    getNotificationPrefs(user.id),
    listMembers(actor),
    prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } }),
  ]);
  const people = members.filter((m) => m.userId !== user.id).map((m) => ({ userId: m.userId, name: m.name }));
  return (
    <div className="mx-auto grid max-w-2xl gap-6 p-6">
      <h2 className="text-xl font-semibold">{t("Profile and preferences")}</h2>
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
            emailConfigured={mailConfigured()}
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
    </div>
  );
}
