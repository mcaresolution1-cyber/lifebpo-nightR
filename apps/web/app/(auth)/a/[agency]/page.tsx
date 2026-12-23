import { agencyBySlug } from "@teamhub/core";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNext } from "@/lib/safe-next";
import { getSession } from "@/lib/session";

export async function generateMetadata({ params }: { params: Promise<{ agency: string }> }): Promise<Metadata> {
  const brand = await agencyBySlug((await params).agency);
  return { title: brand ? { absolute: `Sign in · ${brand.name}` } : "Sign in" };
}

/** A partner agency's sign-in page: the agency's name and colour; its people land in their CRM portal. */
export default async function AgencySignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ agency: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ agency }, { next: rawNext }] = await Promise.all([params, searchParams]);
  const brand = await agencyBySlug(agency);
  if (!brand) notFound();
  const next = safeNext(rawNext);
  if (await getSession()) redirect(next);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in to {brand.name}</CardTitle>
        <CardDescription>Use your {brand.name} email address.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <LoginForm next={next} />
        <p className="text-center text-xs text-muted-foreground">New here? Open the invite link from your email.</p>
      </CardContent>
    </Card>
  );
}
