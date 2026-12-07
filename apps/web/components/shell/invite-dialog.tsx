"use client";

import type { Role } from "@teamhub/db";
import { CheckIcon, CopyIcon, UserPlusIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { inviteMemberAction } from "@/app/w/[slug]/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";

export function InviteDialog({
  slug,
  workspaceName,
  roles,
  trigger,
}: {
  slug: string;
  workspaceName: string;
  roles: { value: Role; label: string }[];
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<{ link: string; emailed: boolean; email: string }>();
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function reset() {
    setError(undefined);
    setResult(undefined);
    setCopied(false);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const role = String(form.get("role") ?? "AGENT") as Role;
    setError(undefined);
    startTransition(async () => {
      const res = await inviteMemberAction(slug, { email, role });
      if (!res.ok) return setError(res.error);
      setResult(res.data);
      toast.success(res.data.emailed ? `Invite emailed to ${res.data.email}` : `Invite created for ${res.data.email}`);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline" className="w-full">
            <UserPlusIcon /> Invite people
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to {workspaceName}</DialogTitle>
          <DialogDescription>Only company email addresses can be invited. Invites expire after 7 days.</DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="grid gap-3">
            <p className="text-sm">
              {result.emailed
                ? `We emailed an invite to ${result.email}. You can also share this link with them directly:`
                : `Email is not configured, so share this link with ${result.email} yourself:`}
            </p>
            <div className="flex gap-2">
              <Input readOnly value={result.link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Copy invite link"
                onClick={async () => {
                  await navigator.clipboard.writeText(result.link);
                  setCopied(true);
                }}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">This link is shown only once.</p>
            <DialogFooter>
              <Button variant="outline" onClick={reset}>
                Invite another
              </Button>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="invite-email">Company email</Label>
              <Input id="invite-email" name="email" type="email" required autoFocus placeholder="name@company.com" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="invite-role">Role</Label>
              <NativeSelect
                id="invite-role"
                name="role"
                defaultValue={roles.some((r) => r.value === "AGENT") ? "AGENT" : roles[0]?.value}
              >
                {roles.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <FormMessage message={error} />
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending ? "Sending…" : "Send invite"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
