import type { Metadata } from "next";
import { APP_NAME } from "@/components/brand";
import { requireActor } from "@/lib/session";

export const metadata: Metadata = { title: "Help" };

export default async function HelpPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireActor((await params).slug);
  return (
    <article className="mx-auto grid max-w-2xl gap-4 p-6 text-sm leading-6">
      <h2 className="text-xl font-semibold">Help</h2>
      <section>
        <h3 className="font-semibold">Signing in</h3>
        <p>
          {APP_NAME} accepts company email addresses only, and accounts are created from invite links. If your invite expired, ask
          your manager or an admin to send a new one. Use &ldquo;Forgot password?&rdquo; on the sign-in page to reset your
          password; resetting signs you out on every other device.
        </p>
      </section>
      <section>
        <h3 className="font-semibold">Roles</h3>
        <p>
          Roles (Owner, Admin, Head of Department, Manager, Team Lead, Agent, Guest) decide what you can do. Job titles such as
          Closer or Verifier are labels only and do not change permissions.
        </p>
      </section>
      <section>
        <h3 className="font-semibold">Inviting people</h3>
        <p>
          Owners, Admins, Heads of Department and Managers can invite colleagues to roles below their own. Invite links expire
          after 7 days and can be revoked from Members and invites.
        </p>
      </section>
      <section>
        <h3 className="font-semibold">Getting help</h3>
        <p>Contact your workspace admin for account or access problems.</p>
      </section>
    </article>
  );
}
