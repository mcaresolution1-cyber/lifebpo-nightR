import { listMyWorkspaces } from "@teamhub/core";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { APP_NAME, BrandMark } from "@/components/brand";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "No workspace" };

export default async function NoWorkspacePage() {
  const user = await requireUser();
  const workspaces = await listMyWorkspaces(user.id);
  if (workspaces[0]) redirect(`/w/${workspaces[0].slug}`);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <div className="flex items-center gap-2 text-xl font-semibold">
        <BrandMark /> {APP_NAME}
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>No active workspace</CardTitle>
          <CardDescription>
            {user.email} is not an active member of any workspace. You may have been deactivated, or your invite has not been
            accepted yet. Contact your admin.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SignOutButton />
        </CardContent>
      </Card>
    </main>
  );
}
