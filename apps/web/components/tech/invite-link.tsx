"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface DeliveredInvite {
  email: string;
  link: string;
  emailed: boolean;
  expiresAt: string;
}

/** A Super Admin invite link, shown once after it is made. */
export function InviteLinkNotice({ invite }: { invite: DeliveredInvite }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      role="status"
      className="grid gap-2 rounded-lg border border-success/40 bg-success/5 p-3 text-sm"
      data-testid="super-admin-invite"
    >
      <p>
        Super Admin invite for <strong>{invite.email}</strong>{" "}
        {invite.emailed ? "was emailed." : "was not emailed (no mail server): send them this link yourself."} It works once and
        expires {new Date(invite.expiresAt).toLocaleDateString(undefined, { dateStyle: "medium" })}.
      </p>
      <div className="flex gap-2">
        <Input readOnly value={invite.link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(invite.link).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
