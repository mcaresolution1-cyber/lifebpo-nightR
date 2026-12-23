"use client";

import { KeyRoundIcon, LockIcon, LogInIcon, RotateCcwIcon, ShieldAlertIcon } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { type FormEvent, type Ref, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { ApiError, api } from "@/lib/chat/api-client";

type State = "none" | "activate" | "pin" | "locked" | "suspended";

/** Attributes that keep browsers and password managers from filling a saved sign-in password into a PIN field. */
const NO_AUTOFILL = {
  autoComplete: "new-password",
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

/**
 * The CRM's door: first entry with the access code (and choosing a PIN), the PIN on a new device or after idling, and a
 * PIN reset for people who forgot or locked theirs, confirmed with their normal account sign-in.
 *
 * Every submit reaches the server and every failure is shown: the button is never disabled by what the field holds, and
 * the PIN is read from the field itself, so a value a browser filled in without telling the page is still sent (and the
 * server explains what is wrong with it) instead of nothing happening.
 */
export function CrmGate({
  slug,
  state,
  name,
  email,
  hasPassword,
  recentSignIn,
  brand,
}: {
  slug: string;
  state: State;
  name: string;
  email: string;
  hasPassword: boolean;
  recentSignIn: boolean;
  /** A partner agency's portal: its name replaces the company's CRM name. */
  brand?: { name: string; color: string } | null;
}) {
  const path = usePathname();
  const search = useSearchParams();
  const [resetting, setResetting] = useState(search.get("reset") === "1" && state !== "activate" && state !== "none");
  const goingTo = path.endsWith("/crm/team") ? "Team and Access" : null;

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-card">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
            {resetting ? (
              <RotateCcwIcon className="size-5" />
            ) : state === "locked" || state === "suspended" ? (
              <ShieldAlertIcon className="size-5" />
            ) : state === "activate" || state === "none" ? (
              <KeyRoundIcon className="size-5" />
            ) : (
              <LockIcon className="size-5" />
            )}
          </span>
          <div>
            <h1 className="text-base font-semibold">
              {resetting ? "Reset your CRM PIN" : brand ? `${brand.name} CRM` : "Closer CRM"}
            </h1>
            <p className="text-sm text-muted-foreground">{name}</p>
          </div>
        </div>
        {state === "suspended" ? (
          <p role="alert" className="text-sm">
            Your CRM access is suspended. Ask a CRM admin if you think this is a mistake.
          </p>
        ) : resetting ? (
          <ResetForm
            slug={slug}
            email={email}
            hasPassword={hasPassword}
            recentSignIn={recentSignIn}
            onCancel={() => setResetting(false)}
          />
        ) : state === "locked" ? (
          <div className="grid gap-4">
            <p role="alert" className="text-sm">
              Your CRM PIN is locked after too many wrong attempts. Confirm it is you with your account sign-in and choose a new
              PIN.
            </p>
            <Button onClick={() => setResetting(true)}>
              <RotateCcwIcon /> Reset my PIN
            </Button>
          </div>
        ) : state === "none" ? (
          <div className="grid gap-4" data-testid="crm-no-key">
            <p className="text-sm">
              {brand ? `The ${brand.name} CRM` : "The Closer CRM"} opens with your own private access key. Ask a CRM admin to
              assign you one.
            </p>
            <p className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
              This page updates the moment a key is assigned to you. Then enter it below to open the CRM.
            </p>
            <ActivateForm slug={slug} />
          </div>
        ) : state === "activate" ? (
          <div className="grid gap-4">
            <p className="text-sm" data-testid="crm-key-ready">
              An access key has been assigned to you. Enter it and choose your PIN to open the CRM.
            </p>
            <ActivateForm slug={slug} />
          </div>
        ) : (
          <UnlockForm slug={slug} goingTo={goingTo} onForgot={() => setResetting(true)} />
        )}
      </div>
    </div>
  );
}

function useSubmit(run: (form: FormData) => Promise<void>, onError?: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await run(new FormData(e.currentTarget));
      // Reload without ?reset=1 so the unlocked CRM opens on the page the person asked for.
      window.location.replace(window.location.pathname);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Something went wrong. Try again.");
      setBusy(false);
      onError?.();
    }
  }
  return { error, busy, onSubmit };
}

const field = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

function PinField({
  id,
  label,
  autoFocus,
  inputRef,
}: {
  id: string;
  label: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        ref={inputRef}
        id={id}
        name={id}
        type="password"
        inputMode="numeric"
        autoFocus={autoFocus}
        className="font-mono tracking-[0.4em]"
        required
        {...NO_AUTOFILL}
      />
    </div>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

function UnlockForm({ slug, goingTo, onForgot }: { slug: string; goingTo: string | null; onForgot: () => void }) {
  const pinRef = useRef<HTMLInputElement>(null);
  const { error, busy, onSubmit } = useSubmit(
    async (form) => {
      await api(`/api/w/${slug}/crm/unlock`, { method: "POST", body: { pin: field(form, "crm-pin").trim() } });
    },
    () => {
      // Clear the field for the next attempt (and anything a browser filled in).
      if (pinRef.current) {
        pinRef.current.value = "";
        pinRef.current.focus();
      }
    },
  );
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {goingTo ? `Enter your CRM PIN to open ${goingTo}.` : "Enter your CRM PIN to continue."}
      </p>
      <PinField id="crm-pin" label="CRM PIN" autoFocus inputRef={pinRef} />
      <ErrorLine error={error} />
      <Button type="submit" disabled={busy}>
        <LockIcon /> {busy ? "Checking…" : "Unlock"}
      </Button>
      <button
        type="button"
        onClick={onForgot}
        className="justify-self-start text-sm text-primary underline-offset-4 hover:underline"
      >
        Forgot your PIN?
      </button>
    </form>
  );
}

function ActivateForm({ slug }: { slug: string }) {
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const pin = field(form, "crm-pin");
    if (pin !== field(form, "crm-pin2")) throw new Error("The two PINs do not match.");
    await api(`/api/w/${slug}/crm/activate`, {
      method: "POST",
      body: { code: field(form, "crm-code").trim().toUpperCase(), pin },
    });
  });
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Enter the private access key an admin gave you, then choose your personal 6-digit CRM PIN. You will use the PIN to unlock
        the CRM on a new device and after 30 minutes away.
      </p>
      <div className="grid gap-1.5">
        <Label htmlFor="crm-code">Private access key</Label>
        <Input
          id="crm-code"
          name="crm-code"
          autoFocus
          placeholder="XXXX-XXXX-XXXX"
          className="font-mono tracking-wider uppercase"
          required
          {...NO_AUTOFILL}
          autoComplete="off"
        />
      </div>
      <PinField id="crm-pin" label="New PIN (6 digits)" />
      <PinField id="crm-pin2" label="Repeat the PIN" />
      <ErrorLine error={error} />
      <Button type="submit" disabled={busy}>
        <KeyRoundIcon /> {busy ? "Checking…" : "Open the CRM"}
      </Button>
    </form>
  );
}

function ResetForm({
  slug,
  email,
  hasPassword,
  recentSignIn,
  onCancel,
}: {
  slug: string;
  email: string;
  hasPassword: boolean;
  recentSignIn: boolean;
  onCancel: () => void;
}) {
  const [needSignIn, setNeedSignIn] = useState(!hasPassword && !recentSignIn);
  const { error, busy, onSubmit } = useSubmit(async (form) => {
    const pin = field(form, "new-pin");
    if (pin !== field(form, "new-pin2")) throw new Error("The two PINs do not match.");
    try {
      await api(`/api/w/${slug}/crm/reset-pin`, {
        method: "POST",
        body: { pin, ...(hasPassword ? { password: field(form, "account-password") } : {}) },
      });
    } catch (e) {
      if (e instanceof ApiError && e.message === "REAUTH_REQUIRED") {
        setNeedSignIn(true);
        throw new Error("Sign in again to confirm it is you.");
      }
      throw e;
    }
  });

  if (needSignIn)
    return (
      <div className="grid gap-4">
        <p className="text-sm">
          You sign in with Google. To confirm it is you, sign in again; you come straight back here to choose a new PIN.
        </p>
        <Button
          onClick={async () => {
            const next = `${window.location.pathname}?reset=1`;
            await authClient.signOut().catch(() => undefined);
            window.location.replace(`/login?next=${encodeURIComponent(next)}`);
          }}
        >
          <LogInIcon /> Sign in again
        </Button>
        <button type="button" onClick={onCancel} className="justify-self-start text-sm text-muted-foreground hover:underline">
          Back
        </button>
      </div>
    );

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {hasPassword
          ? "Confirm it is you with the password you use to sign in to TeamHub, then choose a new 6-digit CRM PIN."
          : "Choose a new 6-digit CRM PIN."}{" "}
        This also locks the CRM on your other devices.
      </p>
      {hasPassword ? (
        <div className="grid gap-1.5">
          {/* Lets password managers offer the right saved sign-in for this field. */}
          <input type="email" name="username" autoComplete="username" defaultValue={email} hidden readOnly />
          <Label htmlFor="account-password">Account password</Label>
          <Input
            id="account-password"
            name="account-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
          />
        </div>
      ) : null}
      <PinField id="new-pin" label="New CRM PIN (6 digits)" autoFocus={!hasPassword} />
      <PinField id="new-pin2" label="Repeat the new PIN" />
      <ErrorLine error={error} />
      <Button type="submit" disabled={busy}>
        <RotateCcwIcon /> {busy ? "Saving…" : "Set new PIN"}
      </Button>
      <button type="button" onClick={onCancel} className="justify-self-start text-sm text-muted-foreground hover:underline">
        Back
      </button>
    </form>
  );
}
