"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

export function ForgotPasswordForm() {
  const [state, setState] = useState<{ pending?: boolean; error?: string; sent?: boolean }>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setState({ pending: true });
    const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setState(error ? { error: error.message ?? "Could not send the email." } : { sent: true });
  }

  if (state.sent) {
    return <FormMessage tone="success" message="If that address has an account, a reset link is on its way. Check your inbox." />;
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="email">Company email</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </div>
      <FormMessage message={state.error} />
      <Button type="submit" disabled={state.pending}>
        {state.pending ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  );
}
