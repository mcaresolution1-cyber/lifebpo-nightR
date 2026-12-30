"use client";

import type { EmailLogDTO, WorkspaceEmailDTO } from "@teamhub/core";
import { AlertTriangleIcon, CheckCircle2Icon, ClockIcon, MailCheckIcon, MailXIcon, SendIcon, XCircleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { StatusPill, type Tone } from "@/components/ui/status-pill";
import { api } from "@/lib/chat/api-client";

const KIND_LABEL: Record<string, string> = {
  invite: "Invite",
  reset: "Password reset",
  test: "Test",
  hr: "HR email",
  violation: "Violation",
  shift: "Shift reminder",
  digest: "Digest",
  notification: "Notification",
};

const STATUS: Record<EmailLogDTO["status"], { tone: Tone; icon: typeof CheckCircle2Icon; label: string }> = {
  SENT: { tone: "success", icon: CheckCircle2Icon, label: "Sent" },
  QUEUED: { tone: "info", icon: ClockIcon, label: "Sending" },
  FAILED: { tone: "danger", icon: XCircleIcon, label: "Failed" },
  SKIPPED: { tone: "warning", icon: AlertTriangleIcon, label: "Not sent" },
};

export function EmailStatusPill({ status }: { status: EmailLogDTO["status"] }) {
  const s = STATUS[status];
  return (
    <StatusPill tone={s.tone} icon={s.icon}>
      {s.label}
    </StatusPill>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function EmailSettings({ slug, initial, log }: { slug: string; initial: WorkspaceEmailDTO; log: EmailLogDTO[] }) {
  const router = useRouter();
  const [f, setF] = useState({
    violationLate: initial.violationLate,
    violationNoShow: initial.violationNoShow,
    violationBreak: initial.violationBreak,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [test, setTest] = useState<{ ok: boolean; to: string; error?: string } | null>(null);
  const [kind, setKind] = useState("");
  const [rows, setRows] = useState(log);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setBusy("save");
    try {
      await api(`/api/w/${slug}/admin/email`, { method: "PUT", body: f });
      toast.success("Email choices saved.");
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
      const r = await api<{ ok: boolean; to: string; error?: string }>(`/api/w/${slug}/admin/email/test`, {
        method: "POST",
        body: { to: testTo },
      });
      setTest(r);
      await reload(kind);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function reload(k: string) {
    setKind(k);
    try {
      setRows(await api<EmailLogDTO[]>(`/api/w/${slug}/admin/email/log${k ? `?kind=${k}` : ""}`));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Status
            {initial.ready ? (
              <StatusPill tone="success" icon={MailCheckIcon}>
                Email is working
              </StatusPill>
            ) : (
              <StatusPill tone="warning" icon={MailXIcon}>
                Email is not set up
              </StatusPill>
            )}
          </CardTitle>
          <CardDescription>
            The mail server is set up by the Tech Administration for every workspace.{" "}
            {initial.ready
              ? `Emails are sent from ${initial.from}.`
              : "Until it is, no email is sent: invite links have to be copied by hand and people cannot reset their own password."}
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Attendance violation emails</CardTitle>
          <CardDescription>
            Each violation is emailed once to the person, to everyone with the HR role, and to the leads of the person&apos;s
            teams. Super Admins, Admins and guests are not checked.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Toggle
              checked={f.violationLate}
              onChange={(v) => set("violationLate", v)}
              label="Late check-in"
              help="Checked in after the shift's grace time."
            />
            <Toggle
              checked={f.violationNoShow}
              onChange={(v) => set("violationNoShow", v)}
              label="No-show"
              help="Rostered for a shift that ended without a check-in."
            />
            <Toggle
              checked={f.violationBreak}
              onChange={(v) => set("violationBreak", v)}
              label="Break overrun"
              help="A break past its type's limit, or all breaks past the shift's allowance."
            />
            <div>
              <Button type="submit" disabled={busy === "save"}>
                {busy === "save" ? "Saving…" : "Save"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Send a test email</CardTitle>
          <CardDescription>Checks the saved settings with your mail server and shows its answer.</CardDescription>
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
            <Button type="submit" variant="outline" disabled={busy === "test" || !initial.ready}>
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

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <CardTitle>Sent emails</CardTitle>
            <CardDescription>
              The last 100 emails over 90 days. Only who, what and whether it arrived: never the text.
            </CardDescription>
          </div>
          <NativeSelect
            aria-label="Show emails of kind"
            className="w-44"
            value={kind}
            onChange={(e) => void reload(e.target.value)}
          >
            <option value="">All emails</option>
            {Object.entries(KIND_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </CardHeader>
        <CardContent>{rows.length ? <EmailLogTable rows={rows} /> : <EmptyState compact title="No emails yet" />}</CardContent>
      </Card>
    </div>
  );
}

export function EmailLogTable({ rows }: { rows: EmailLogDTO[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="email-log">
        <thead className="text-start text-xs text-muted-foreground">
          <tr>
            <th className="py-2 pe-3 text-start font-medium">When</th>
            <th className="py-2 pe-3 text-start font-medium">Kind</th>
            <th className="py-2 pe-3 text-start font-medium">To</th>
            <th className="py-2 pe-3 text-start font-medium">Subject</th>
            <th className="py-2 text-start font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t align-top">
              <td className="py-2 pe-3 whitespace-nowrap text-muted-foreground">{when(r.createdAt)}</td>
              <td className="py-2 pe-3 whitespace-nowrap">{KIND_LABEL[r.kind] ?? r.kind}</td>
              <td className="py-2 pe-3">{r.to}</td>
              <td className="py-2 pe-3">{r.subject}</td>
              <td className="py-2">
                <EmailStatusPill status={r.status} />
                {r.error ? <p className="mt-1 max-w-72 text-xs break-words text-muted-foreground">{r.error}</p> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
