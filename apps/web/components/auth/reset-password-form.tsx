"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, setState] = useState<{ pending?: boolean; error?: string; done?: boolean }>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("confirm") ?? "")) return setState({ error: "Passwords do not match." });
    setState({ pending: true });
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    setState(error ? { error: error.message ?? "This link is invalid or expired." } : { done: true });
  }

  if (state.done) {
    return (
      <div className="grid gap-3">
        <FormMessage tone="success" message="Password changed. You were signed out everywhere else." />
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="password">New password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
        <p className="text-xs text-muted-foreground">At least 10 characters.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="confirm">Confirm password</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </div>
      <FormMessage message={state.error} />
      <Button type="submit" disabled={state.pending}>
        {state.pending ? "Saving…" : "Set new password"}
      </Button>
    </form>
  );
}
