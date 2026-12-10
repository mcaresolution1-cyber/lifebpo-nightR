"use client";

import { UsersIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";

/** The workspace Owner sets up the CRM by becoming its first Super Admin (once). */
export function CrmBootstrap({
  slug,
  configured,
  needsSuperAdmin,
}: {
  slug: string;
  configured: boolean;
  needsSuperAdmin: boolean;
}) {
  const [code, setCode] = useState<string | null>(null);
  if (!configured)
    return (
      <p className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        The server has no CRM encryption key yet. Add <code>CRM_ENCRYPTION_KEY</code> (32 random bytes, e.g. from{" "}
        <code>openssl rand -hex 32</code>) to the server&apos;s <code>.env</code>, keep a copy somewhere safe, and restart.
        Without the key, CRM data cannot be read.
      </p>
    );
  if (code)
    return (
      <div className="grid max-w-md gap-3 rounded-lg border p-4">
        <p className="text-sm">Your access code (shown once):</p>
        <p className="rounded-md bg-muted p-4 text-center font-mono text-2xl tracking-widest select-all">{code}</p>
        <Button asChild>
          <Link href={`/w/${slug}/crm`}>Open the CRM and choose your PIN</Link>
        </Button>
      </div>
    );
  if (!needsSuperAdmin)
    return (
      <div className="grid max-w-xl gap-3">
        <p className="text-sm">
          The CRM has a Super Admin. CRM admins add closers, writing agents and leaders, issue access codes and unlock people in
          Team and Access. You are asked for your CRM PIN first; if you forgot it or it is locked, choose “Forgot your PIN?” there
          and confirm with your account sign-in to set a new one.
        </p>
        <div>
          <Button asChild>
            <Link href={`/w/${slug}/crm/team`}>
              <UsersIcon /> Open Team and Access
            </Link>
          </Button>
        </div>
      </div>
    );
  return (
    <div className="grid max-w-xl gap-3">
      <p className="text-sm">
        Nobody can use the CRM yet. Make yourself its first Super Admin: you get a one-time access code, choose a personal PIN,
        and can then add closers, writing agents, team leaders and admins. If you lost or did not use an earlier code, this gives
        you a new one.
      </p>
      <div>
        <Button
          onClick={() =>
            api<{ code: string }>(`/api/w/${slug}/crm/bootstrap`, { method: "POST" })
              .then((r) => setCode(r.code))
              .catch((e: Error) => toast.error(e.message))
          }
        >
          Become the CRM Super Admin
        </Button>
      </div>
    </div>
  );
}
