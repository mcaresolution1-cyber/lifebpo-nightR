import { findUsableInvite, ROLE_LABEL } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import type { Metadata } from "next";
import Link from "next/link";
import { GoogleButton } from "@/components/auth/google-button";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { InviteSignupForm } from "@/components/auth/invite-signup-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { acceptInviteAsCurrentUser } from "./actions";

export const metadata: Metadata = { title: "Join your team" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findUsableInvite(token);

  if (!invite) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Invite not valid</CardTitle>
          <CardDescription>
            This invite link was already used, revoked or has expired. Ask your manager or admin to send a new one.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Go to sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const heading = (
    <CardHeader>
      <CardTitle>Join {invite.workspace.name}</CardTitle>
      <CardDescription>
        You were invited as <strong>{ROLE_LABEL[invite.role]}</strong> with {invite.email}.
      </CardDescription>
    </CardHeader>
  );

  const session = await getSession();
  if (session) {
    const sameEmail = session.user.email.toLowerCase() === invite.email;
    return (
      <Card>
        {heading}
        <CardContent className="grid gap-3">
          {sameEmail ? (
            <form action={acceptInviteAsCurrentUser.bind(null, token)}>
              <Button type="submit" className="w-full">
                Join workspace
              </Button>
            </form>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                You are signed in as {session.user.email}. Sign out, then open this link again to join with {invite.email}.
              </p>
              <SignOutButton />
            </>
          )}
        </CardContent>
      </Card>
    );
  }

  const existing = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } });
  return (
    <Card>
      {heading}
      <CardContent className="grid gap-4">
        {existing ? (
          <>
            <p className="text-sm text-muted-foreground">You already have an account. Sign in and you will join automatically.</p>
            <Button asChild className="w-full">
              <Link href={`/login?next=${encodeURIComponent(`/w/${invite.workspace.slug}`)}`}>Sign in to join</Link>
            </Button>
          </>
        ) : (
          <>
            <InviteSignupForm token={token} email={invite.email} />
            {env.googleEnabled ? <GoogleButton callbackURL={`/w/${invite.workspace.slug}`} label="Join with Google" /> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
