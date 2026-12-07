import { prisma } from "@teamhub/db";
import type { Metadata } from "next";
import { PasswordForm } from "@/components/settings/password-form";
import { ProfileForm } from "@/components/settings/profile-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActor, requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Profile and preferences" };

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireActor(slug);
  const user = await requireUser();
  const hasPassword = (await prisma.account.count({ where: { userId: user.id, providerId: "credential" } })) > 0;
  return (
    <div className="mx-auto grid max-w-2xl gap-6 p-6">
      <h2 className="text-xl font-semibold">Profile and preferences</h2>
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Your name is shown to everyone in your workspaces.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm slug={slug} name={user.name} email={user.email} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>
            {hasPassword
              ? "Changing your password signs you out on other devices."
              : "You sign in with Google, so there is no password to change."}
          </CardDescription>
        </CardHeader>
        {hasPassword ? (
          <CardContent>
            <PasswordForm />
          </CardContent>
        ) : null}
      </Card>
      <p className="text-sm text-muted-foreground">Theme (light, dark or system) is in the menu under your name.</p>
    </div>
  );
}
