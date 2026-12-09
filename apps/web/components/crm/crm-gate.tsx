"use client";

import { KeyRoundIcon, LockIcon, ShieldAlertIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/chat/api-client";

type State = "activate" | "pin" | "locked" | "suspended";

/** The CRM's door: first entry with the access code (and choosing a PIN), or the PIN on a new device / after idling. */
export function CrmGate({ slug, state, name }: { slug: string; state: State; name: string }) {
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (state === "activate" && pin !== pin2) return setError("The two PINs do not match.");
    setBusy(true);
    try {
      await api(`/api/w/${slug}/crm/${state === "activate" ? "activate" : "unlock"}`, {
        method: "POST",
        body: state === "activate" ? { code, pin } : { pin },
      });
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setPin("");
      setPin2("");
      setBusy(false);
    }
  }

  const pinInput = (value: string, set: (v: string) => void, id: string, label: string, auto?: boolean) => (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        autoFocus={auto}
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="font-mono tracking-[0.4em]"
        required
      />
    </div>
  );

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            {state === "locked" || state === "suspended" ? (
              <ShieldAlertIcon className="size-5" />
            ) : state === "activate" ? (
              <KeyRoundIcon className="size-5" />
            ) : (
              <LockIcon className="size-5" />
            )}
          </span>
          <div>
            <h1 className="text-base font-semibold">Closer CRM</h1>
            <p className="text-sm text-muted-foreground">{name}</p>
          </div>
        </div>
        {state === "locked" ? (
          <p className="text-sm">
            Your CRM access is locked after too many wrong attempts. Ask a CRM admin for a new access code.
          </p>
        ) : state === "suspended" ? (
          <p className="text-sm">Your CRM access is suspended. Ask a CRM admin if you think this is a mistake.</p>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            {state === "activate" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Enter the access code an admin gave you, then choose your personal 6-digit CRM PIN. You will use the PIN to
                  unlock the CRM on a new device and after 30 minutes away.
                </p>
                <div className="grid gap-1.5">
                  <Label htmlFor="crm-code">Access code</Label>
                  <Input
                    id="crm-code"
                    autoComplete="off"
                    autoFocus
                    placeholder="XXXX-XXXX-XXXX"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    className="font-mono tracking-wider"
                    required
                  />
                </div>
                {pinInput(pin, setPin, "crm-pin", "New PIN (6 digits)")}
                {pinInput(pin2, setPin2, "crm-pin2", "Repeat the PIN")}
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Enter your CRM PIN to continue.</p>
                {pinInput(pin, setPin, "crm-pin", "CRM PIN", true)}
              </>
            )}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <Button
              type="submit"
              disabled={busy || pin.length !== 6}
              className="bg-emerald-700 text-white hover:bg-emerald-700/90"
            >
              {state === "activate" ? "Activate CRM access" : "Unlock"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
