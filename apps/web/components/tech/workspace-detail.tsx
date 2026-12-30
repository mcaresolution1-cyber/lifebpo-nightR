"use client";

import type { TechWorkspaceDetail } from "@teamhub/core";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import { ExternalLinkIcon, MailPlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { SuperAdminCrown } from "@/components/ui/status";
import { api } from "@/lib/chat/api-client";
import { type DeliveredInvite, InviteLinkNotice } from "./invite-link";

export function TechWorkspaceDetailView({ detail }: { detail: TechWorkspaceDetail }) {
  const router = useRouter();
  const base = `/api/tech/workspaces/${detail.slug}`;
  const [email, setEmail] = useState("");
  const [promote, setPromote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<DeliveredInvite | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (done) toast.success(done);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <CardTitle>Admin console</CardTitle>
            <CardDescription>
              Members, roles, teams, permissions, security, agencies, email choices and the audit log, with Super Admin rights.
              You are not added as a member.
            </CardDescription>
          </div>
          <Button asChild>
            <a href={`/w/${detail.slug}/admin`}>
              <ExternalLinkIcon aria-hidden /> Open Admin console
            </a>
          </Button>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Super Admins</CardTitle>
          <CardDescription>
            Super Admins run the workspace (shown with a crown). Only you can appoint or remove them: no one inside a workspace
            can make someone a Super Admin.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          {detail.superAdmins.length ? (
            <ul className="grid gap-2" data-testid="super-admins">
              {detail.superAdmins.map((s) => (
                <li key={s.userId} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                  <SuperAdminCrown label="Super Admin" />
                  <span className="font-medium">{s.name}</span>
                  <span className="text-muted-foreground">{s.email}</span>
                  <span className="ms-auto">
                    <ConfirmButton
                      label="Make Admin"
                      ariaLabel={`Remove ${s.name} as Super Admin`}
                      title={`Remove ${s.name} as Super Admin?`}
                      description="They stay in the workspace as an Admin."
                      confirmLabel="Make Admin"
                      onConfirm={() =>
                        run(
                          `rm-${s.userId}`,
                          () => api(`${base}/super-admins/${s.userId}`, { method: "PUT", body: { superAdmin: false } }),
                          `${s.name} is now an Admin.`,
                        )
                      }
                    />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-warning">This workspace has no Super Admin yet.</p>
          )}

          {detail.pendingSuperAdmins.length ? (
            <div className="grid gap-2">
              <h3 className="text-sm font-semibold">Invited, not yet joined</h3>
              <ul className="grid gap-2">
                {detail.pendingSuperAdmins.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
                    <span>{p.email}</span>
                    <span className="text-xs text-muted-foreground">
                      expires {new Date(p.expiresAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ms-auto"
                      disabled={busy === `rv-${p.id}`}
                      onClick={() =>
                        run(`rv-${p.id}`, () => api(`${base}/invites/${p.id}`, { method: "DELETE" }), "Invite revoked.")
                      }
                    >
                      Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run("invite", async () => {
                setInvite(await api<DeliveredInvite>(`${base}/super-admins`, { method: "POST", body: { email } }));
                setEmail("");
              });
            }}
          >
            <div className="grid min-w-64 flex-1 gap-1.5">
              <Label htmlFor="sa-email">Invite a new Super Admin</Label>
              <Input
                id="sa-email"
                type="email"
                required
                value={email}
                placeholder="name@company.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy === "invite"}>
              <MailPlusIcon aria-hidden /> {busy === "invite" ? "Inviting…" : "Invite"}
            </Button>
          </form>
          {invite ? <InviteLinkNotice invite={invite} /> : null}

          {detail.others.length ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!promote) return;
                const who = detail.others.find((o) => o.userId === promote);
                void run(
                  "promote",
                  async () => {
                    await api(`${base}/super-admins/${promote}`, { method: "PUT", body: { superAdmin: true } });
                    setPromote("");
                  },
                  `${who?.name ?? "They"} is now a Super Admin.`,
                );
              }}
            >
              <div className="grid min-w-64 flex-1 gap-1.5">
                <Label htmlFor="sa-promote">Or make an existing member a Super Admin</Label>
                <NativeSelect id="sa-promote" value={promote} onChange={(e) => setPromote(e.target.value)}>
                  <option value="">Choose a member…</option>
                  {detail.others.map((o) => (
                    <option key={o.userId} value={o.userId}>
                      {o.name} · {o.email} · {ROLE_LABEL[o.role]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Button type="submit" variant="outline" disabled={!promote || busy === "promote"}>
                Make Super Admin
              </Button>
            </form>
          ) : null}
          <FormMessage message={error} />
        </CardContent>
      </Card>

      <DeleteWorkspaceCard slug={detail.slug} name={detail.name} />
    </div>
  );
}

function DeleteWorkspaceCard({ slug, name }: { slug: string; name: string }) {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const matches = typed.trim().toLowerCase() === slug;

  async function remove() {
    setPending(true);
    setError(null);
    try {
      await api(`/api/tech/workspaces/${slug}`, { method: "DELETE", body: { confirm: typed } });
      toast.success(`${name} was deleted.`);
      router.replace("/tech");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>Delete workspace</CardTitle>
        <CardDescription>
          Deletes {name} and everything in it: channels, messages, files, CRM applications, attendance, reports and its audit log.
          People keep their accounts and any other workspace they belong to. This cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Dialog onOpenChange={(open) => (open ? null : (setTyped(""), setError(null)))}>
          <DialogTrigger asChild>
            <Button variant="destructive">Delete workspace…</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>
              Everything in this workspace is removed for everyone, permanently. Type <strong>{slug}</strong> to confirm.
            </DialogDescription>
            <div className="grid gap-2">
              <Label htmlFor="tech-confirm-workspace">Workspace URL</Label>
              <Input
                id="tech-confirm-workspace"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                placeholder={slug}
              />
              <FormMessage message={error} />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button variant="destructive" disabled={!matches || pending} onClick={() => void remove()}>
                {pending ? "Deleting…" : "Delete forever"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
