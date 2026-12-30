"use client";

import type { MailSettingsDTO } from "@teamhub/core";
import { CheckCircle2Icon, MailCheckIcon, MailXIcon, SendIcon, ServerIcon, XCircleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { api } from "@/lib/chat/api-client";

/** Common providers: fills host, port and security (the username and password are yours). */
const PRESETS: { name: string; host: string; port: number; security: MailSettingsDTO["security"]; hint: string }[] = [
  {
    name: "Google Workspace / Gmail",
    host: "smtp.gmail.com",
    port: 587,
    security: "starttls",
    hint: "Username: the full address. Password: an app password (Google account → Security → App passwords).",
  },
  {
    name: "Microsoft 365 / Outlook",
    host: "smtp.office365.com",
    port: 587,
    security: "starttls",
    hint: "Username: the full mailbox address. SMTP AUTH must be turned on for that mailbox.",
  },
  {
    name: "Zoho Mail",
    host: "smtp.zoho.com",
    port: 465,
    security: "ssl",
    hint: "Username: the full address. Use an app-specific password if two-factor sign-in is on.",
  },
  {
    name: "SendGrid",
    host: "smtp.sendgrid.net",
    port: 587,
    security: "starttls",
    hint: "Username: apikey (the word). Password: your SendGrid API key. The sender must be verified in SendGrid.",
  },
  {
    name: "Amazon SES",
    host: "email-smtp.us-east-1.amazonaws.com",
    port: 587,
    security: "starttls",
    hint: "Change the region in the host to yours. Use SES SMTP credentials, not your AWS keys.",
  },
];

const base = "/api/tech/email";

/** Tech Administration → Email server: the one SMTP server every workspace sends through. */
export function MailServerSettings({ initial }: { initial: MailSettingsDTO }) {
  const router = useRouter();
  const [f, setF] = useState({
    enabled: initial.enabled,
    host: initial.host,
    port: String(initial.port),
    security: initial.security,
    username: initial.username,
    fromName: initial.fromName,
    fromEmail: initial.fromEmail,
    replyTo: initial.replyTo,
  });
  const [password, setPassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [test, setTest] = useState<{ ok: boolean; to: string; error?: string } | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const source = initial.configured && initial.enabled ? "platform" : initial.serverFallback ? "server" : null;

  async function save() {
    setBusy("save");
    try {
      await api(base, {
        method: "PUT",
        body: {
          ...f,
          port: Number(f.port),
          ...(removePassword ? { password: "" } : password ? { password } : {}),
        },
      });
      setPassword("");
      setRemovePassword(false);
      toast.success("Mail server saved. Send a test email to check it.");
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy("test");
    setTest(null);
    try {
      setTest(await api<{ ok: boolean; to: string; error?: string }>(`${base}/test`, { method: "POST", body: { to: testTo } }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Status
            {source === "platform" ? (
              <StatusPill tone="success" icon={MailCheckIcon}>
                Using this mail server
              </StatusPill>
            ) : source === "server" ? (
              <StatusPill tone="info" icon={ServerIcon}>
                Using the server&apos;s SMTP_URL
              </StatusPill>
            ) : (
              <StatusPill tone="warning" icon={MailXIcon}>
                Email is not set up
              </StatusPill>
            )}
          </CardTitle>
          <CardDescription>
            Every workspace sends its invites, password resets, attendance violation notices, HR emails, shift reminders and
            digests through this server. Workspace admins cannot see or change it.{" "}
            {source === null
              ? "Until it is set up, none of these are sent: invite links have to be copied by hand and people cannot reset their own password."
              : null}
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Mail server</CardTitle>
          <CardDescription>
            One mail server for every workspace. The password is stored encrypted and never shown again. Every change is written
            to the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="mail-preset">Provider</Label>
              <NativeSelect
                id="mail-preset"
                defaultValue=""
                onChange={(e) => {
                  const p = PRESETS.find((x) => x.name === e.target.value);
                  if (!p) return setHint(null);
                  setF((x) => ({ ...x, host: p.host, port: String(p.port), security: p.security }));
                  setHint(p.hint);
                }}
              >
                <option value="">Other (fill in below)</option>
                {PRESETS.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
              {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem_10rem]">
              <div className="grid gap-1.5">
                <Label htmlFor="mail-host">SMTP host</Label>
                <Input
                  id="mail-host"
                  value={f.host}
                  onChange={(e) => set("host", e.target.value)}
                  placeholder="smtp.yourcompany.com"
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mail-port">Port</Label>
                <Input
                  id="mail-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={f.port}
                  onChange={(e) => set("port", e.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mail-security">Encryption</Label>
                <NativeSelect
                  id="mail-security"
                  value={f.security}
                  onChange={(e) => set("security", e.target.value as MailSettingsDTO["security"])}
                >
                  <option value="starttls">STARTTLS (587)</option>
                  <option value="ssl">SSL/TLS (465)</option>
                  <option value="none">None (internal relay)</option>
                </NativeSelect>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="mail-user">Username</Label>
                <Input
                  id="mail-user"
                  value={f.username}
                  onChange={(e) => set("username", e.target.value)}
                  autoComplete="off"
                  placeholder="Leave empty if the server needs no sign-in"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mail-pass">Password</Label>
                <Input
                  id="mail-pass"
                  type="password"
                  value={password}
                  disabled={removePassword}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder={initial.hasPassword ? "Saved: leave empty to keep it" : "App password or API key"}
                />
                {initial.hasPassword ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-primary"
                      checked={removePassword}
                      onChange={(e) => setRemovePassword(e.target.checked)}
                    />
                    Remove the saved password
                  </label>
                ) : null}
                {!initial.canStorePassword ? (
                  <p className="text-xs text-destructive">
                    The server has no encryption key (CRM_ENCRYPTION_KEY), so it cannot store a password.
                  </p>
                ) : null}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="mail-from-name">Sender name</Label>
                <Input
                  id="mail-from-name"
                  value={f.fromName}
                  onChange={(e) => set("fromName", e.target.value)}
                  placeholder="Acme HR"
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mail-from">Sender address</Label>
                <Input
                  id="mail-from"
                  type="email"
                  value={f.fromEmail}
                  onChange={(e) => set("fromEmail", e.target.value)}
                  placeholder="no-reply@yourcompany.com"
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mail-reply">Replies go to (optional)</Label>
                <Input
                  id="mail-reply"
                  type="email"
                  value={f.replyTo}
                  onChange={(e) => set("replyTo", e.target.value)}
                  placeholder="hr@yourcompany.com"
                />
              </div>
            </div>

            <Toggle
              checked={f.enabled}
              onChange={(v) => set("enabled", v)}
              label="Send email through this server"
              help={
                initial.serverFallback
                  ? "Turn off to go back to the server's own mail settings without losing these."
                  : "Turn off to stop sending email for now without losing these settings."
              }
            />

            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy === "save"}>
                {busy === "save" ? "Saving…" : "Save mail server"}
              </Button>
              {initial.configured ? (
                <ConfirmButton
                  label="Remove"
                  title="Remove the mail server?"
                  description={
                    initial.serverFallback
                      ? "Emails will be sent with the server's own mail settings instead."
                      : "Emails will stop being sent until a mail server is set up again."
                  }
                  confirmLabel="Remove"
                  destructive
                  onConfirm={async () => {
                    try {
                      await api(base, { method: "DELETE" });
                      toast.success("Mail server removed.");
                      router.refresh();
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  }}
                />
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Send a test email</CardTitle>
          <CardDescription>Checks the saved settings with the mail server and shows its answer.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void sendTest();
            }}
          >
            <div className="grid min-w-64 flex-1 gap-1.5">
              <Label htmlFor="mail-test-to">Send to</Label>
              <Input
                id="mail-test-to"
                type="email"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="Your own address"
              />
            </div>
            <Button type="submit" variant="outline" disabled={busy === "test" || !source}>
              <SendIcon aria-hidden /> {busy === "test" ? "Sending…" : "Send test email"}
            </Button>
          </form>
          {test ? (
            test.ok ? (
              <p role="status" className="flex items-center gap-2 text-sm text-success">
                <CheckCircle2Icon className="size-4" aria-hidden /> Sent to {test.to}. Check that inbox (and its spam folder).
              </p>
            ) : (
              <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
                <XCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  Could not send to {test.to}: {test.error}
                </span>
              </p>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  help,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  help: string;
}) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-primary"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{help}</span>
      </span>
    </label>
  );
}
