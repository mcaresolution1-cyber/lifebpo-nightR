"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { useT } from "@/lib/i18n/client";

export function PasswordForm() {
  const t = useT();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const formEl = e.currentTarget;
        const form = new FormData(formEl);
        const newPassword = String(form.get("new") ?? "");
        if (newPassword !== String(form.get("confirm") ?? "")) return setError(t("New passwords do not match."));
        setError(undefined);
        setPending(true);
        const { error: err } = await authClient.changePassword({
          currentPassword: String(form.get("current") ?? ""),
          newPassword,
          revokeOtherSessions: true,
        });
        setPending(false);
        if (err) return setError(err.message ?? t("Could not change the password."));
        formEl.reset();
        toast.success(t("Password changed. Other devices were signed out."));
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor="pw-current">{t("Current password")}</Label>
        <Input id="pw-current" name="current" type="password" autoComplete="current-password" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="pw-new">{t("New password")}</Label>
        <Input id="pw-new" name="new" type="password" autoComplete="new-password" minLength={10} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="pw-confirm">{t("Confirm new password")}</Label>
        <Input id="pw-confirm" name="confirm" type="password" autoComplete="new-password" required />
      </div>
      <FormMessage message={error} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("Saving…") : t("Change password")}
        </Button>
      </div>
    </form>
  );
}
