import { findUsableInvite, ROLE_LABEL } from "@teamhub/core";
import { prisma } from "@teamhub/db";
import Link from "next/link";
import { acceptInviteAsCurrentUser } from "@/app/(auth)/invite/[token]/actions";
import { GoogleButton } from "@/components/auth/google-button";
import { InviteSignupForm } from "@/components/auth/invite-signup-form";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";

/** The invite card; on /a/{agency}/invite/… it speaks for the agency. */
export async function InviteView({ token, invite }: { token: string; invite: Awaited<ReturnType<typeof findUsableInvite>> }) {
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

  const agency = invite.agency;
  const home = agency ? `/w/${invite.workspace.slug}/crm` : `/w/${invite.workspace.slug}`;
  const heading = agency ? (
    <CardHeader>
      <CardTitle>Join {agency.name}</CardTitle>
      <CardDescription>
        You were invited to the {agency.name} CRM portal with {invite.email}.
      </CardDescription>
    </CardHeader>
  ) : (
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
                {agency ? `Join ${agency.name}` : "Join workspace"}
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
              <Link href={`${agency ? `/a/${agency.slug}` : "/login"}?next=${encodeURIComponent(home)}`}>Sign in to join</Link>
            </Button>
          </>
        ) : (
          <>
            <InviteSignupForm token={token} email={invite.email} />
            {env.googleEnabled ? <GoogleButton callbackURL={home} label="Join with Google" /> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
