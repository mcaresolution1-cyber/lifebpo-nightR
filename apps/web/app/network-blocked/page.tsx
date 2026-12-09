import type { Metadata } from "next";
import Link from "next/link";
import { clientIp } from "@/lib/session";

export const metadata: Metadata = { title: "Network not allowed" };

/** Shown when a workspace's approved-networks list does not include this connection. */
export default async function NetworkBlocked() {
  const ip = await clientIp();
  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">This network is not allowed</h1>
      <p className="max-w-md text-muted-foreground">
        Your workspace only allows connections from approved networks, such as the office or the company VPN. Connect from one of
        them and try again, or ask an admin to add your network.
      </p>
      {ip ? <p className="text-sm text-muted-foreground">Your address: {ip}</p> : null}
      <Link href="/" className="text-primary hover:underline">
        Try again
      </Link>
    </main>
  );
}
