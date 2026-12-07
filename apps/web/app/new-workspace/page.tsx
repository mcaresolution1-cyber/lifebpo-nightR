import { listMyWorkspaces } from "@teamhub/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NewWorkspaceForm } from "@/components/workspace/new-workspace-form";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "New workspace" };

export default async function NewWorkspacePage() {
  const user = await requireUser();
  const workspaces = await listMyWorkspaces(user.id);
  if (!workspaces.some((w) => w.role === "OWNER")) notFound();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>New workspace</CardTitle>
          <CardDescription>For a separate site, brand or business unit. You become its owner.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <NewWorkspaceForm />
          <Link href="/" className="text-center text-sm text-primary hover:underline">
            Cancel
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}
