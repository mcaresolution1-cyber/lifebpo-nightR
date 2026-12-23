"use client";

import type { AgencyDTO, AgencyInviteDTO, AgencyMemberDTO } from "@teamhub/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, HandshakeIcon, KeyRoundIcon, LinkIcon, MailIcon, PencilIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusPill, type Tone } from "@/components/ui/status-pill";
import { api } from "@/lib/chat/api-client";
import { initials } from "@/lib/utils";

type Draft = { name: string; slug: string; color: string; tagline: string; domains: string; active: boolean };

const blank: Draft = { name: "", slug: "", color: "#1d4ed8", tagline: "", domains: "", active: true };
const toSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

const CRM_STATUS: Record<AgencyMemberDTO["crm"], { label: string; tone: Tone }> = {
  none: { label: "No CRM key yet", tone: "warning" },
  PENDING: { label: "Key sent, not used", tone: "info" },
  ACTIVE: { label: "CRM active", tone: "success" },
  SUSPENDED: { label: "CRM suspended", tone: "warning" },
  REVOKED: { label: "CRM revoked", tone: "danger" },
};

/**
 * Admin console → Agencies: partner agencies whose people work this workspace's CRM leads from a portal branded with
 * the agency's name. Add the agency, then invite its people (agency email addresses only); a CRM admin gives each one
 * their CRM key under Closer CRM → Team and Access.
 */
export function Agencies({ slug, agencies, appUrl }: { slug: string; agencies: AgencyDTO[]; appUrl: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState<AgencyDTO | "new" | null>(agencies.length ? null : "new");
  const [openId, setOpenId] = useState<string | null>(agencies[0]?.id ?? null);
  const open = agencies.find((a) => a.id === openId) ?? null;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <CardTitle>Partner agencies</CardTitle>
            <CardDescription>
              An agency&apos;s people sign in with the agency&apos;s email address and see a CRM portal with the agency&apos;s
              name and colour. They work the leads you send them here; nothing is copied out of your CRM.
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => setEditing("new")}>
            <PlusIcon /> Add agency
          </Button>
        </CardHeader>
        <CardContent className="grid gap-3">
          {agencies.length === 0 && editing !== "new" ? (
            <EmptyState
              icon={HandshakeIcon}
              title="No agencies yet"
              description="Add an agency to give its people a branded portal."
            />
          ) : null}
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="agency-list">
            {agencies.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(a.id)}
                  aria-pressed={openId === a.id}
                  className="flex w-full items-center gap-3 rounded-lg border p-3 text-start transition-colors hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary/5"
                >
                  <span
                    aria-hidden
                    className="flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white"
                    style={{ backgroundColor: a.color }}
                  >
                    {initials(a.name)}
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate font-semibold">{a.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {a.emailDomains.map((d) => `@${d}`).join(", ")} · {a.members} {a.members === 1 ? "person" : "people"} ·{" "}
                      {a.openLeads} open {a.openLeads === 1 ? "lead" : "leads"}
                    </span>
                  </span>
                  {a.active ? null : <StatusPill tone="neutral">Off</StatusPill>}
                </button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {editing ? (
        <AgencyForm
          slug={slug}
          agency={editing === "new" ? null : editing}
          onDone={(id) => {
            setEditing(null);
            if (id) setOpenId(id);
            router.refresh();
          }}
        />
      ) : null}

      {open && editing === null ? (
        <AgencyDetail key={open.id} slug={slug} agency={open} appUrl={appUrl} onEdit={() => setEditing(open)} />
      ) : null}
    </div>
  );
}

function AgencyForm({ slug, agency, onDone }: { slug: string; agency: AgencyDTO | null; onDone: (id?: string) => void }) {
  const [d, setD] = useState<Draft>(
    agency
      ? {
          name: agency.name,
          slug: agency.slug,
          color: agency.color,
          tagline: agency.tagline,
          domains: agency.emailDomains.join(", "),
          active: agency.active,
        }
      : blank,
  );
  const [slugTouched, setSlugTouched] = useState(!!agency);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = {
        name: d.name,
        slug: d.slug,
        color: d.color,
        tagline: d.tagline,
        active: d.active,
        emailDomains: d.domains
          .split(/[\s,]+/)
          .map((x) => x.trim())
          .filter(Boolean),
      };
      const saved = await api<AgencyDTO>(`/api/w/${slug}/admin/agencies${agency ? `/${agency.id}` : ""}`, {
        method: agency ? "PUT" : "POST",
        body,
      });
      toast.success(agency ? "Agency saved" : `${saved.name} added`);
      onDone(saved.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the agency.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{agency ? `Edit ${agency.name}` : "Add an agency"}</CardTitle>
        <CardDescription>
          Only addresses on the agency&apos;s email domains can join its portal. Turning an agency off signs its people out at
          once.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="agency-name">Agency name</Label>
              <Input
                id="agency-name"
                value={d.name}
                required
                maxLength={80}
                placeholder="TruePromise&Legacy"
                onChange={(e) => set({ name: e.target.value, ...(slugTouched ? {} : { slug: toSlug(e.target.value) }) })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="agency-domains">Email domains</Label>
              <Input
                id="agency-domains"
                value={d.domains}
                required
                placeholder="truepromiselegacy.com"
                onChange={(e) => set({ domains: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">Separate several with commas.</p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="agency-slug">Sign-in link</Label>
              <div className="flex items-center rounded-md border bg-muted/40 ps-2 text-sm text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
                <span className="shrink-0">/a/</span>
                <input
                  id="agency-slug"
                  value={d.slug}
                  required
                  maxLength={40}
                  className="h-9 min-w-0 flex-1 bg-transparent px-1 text-foreground outline-none"
                  onChange={(e) => {
                    setSlugTouched(true);
                    set({ slug: e.target.value.toLowerCase() });
                  }}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="agency-color">Brand colour</Label>
              <div className="flex items-center gap-2">
                <input
                  id="agency-color"
                  type="color"
                  value={d.color}
                  onChange={(e) => set({ color: e.target.value })}
                  className="h-9 w-12 cursor-pointer rounded-md border bg-background p-1"
                />
                <Input
                  aria-label="Brand colour code"
                  value={d.color}
                  maxLength={7}
                  onChange={(e) => set({ color: e.target.value })}
                  className="w-28 font-mono"
                />
                <span
                  className="inline-flex h-9 items-center rounded-md px-3 text-sm font-semibold text-white"
                  style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(d.color) ? d.color : "#1d4ed8" }}
                >
                  {d.name || "Preview"}
                </span>
              </div>
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="agency-tagline">Tagline on the sign-in page (optional)</Label>
              <Input
                id="agency-tagline"
                value={d.tagline}
                maxLength={120}
                placeholder="Final expense writing team"
                onChange={(e) => set({ tagline: e.target.value })}
              />
            </div>
          </div>
          {agency ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={d.active} onChange={(e) => set({ active: e.target.checked })} />
              Agency is on (its people can sign in)
            </label>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {agency ? "Save agency" : "Add agency"}
            </Button>
            <Button type="button" variant="outline" onClick={() => onDone()}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

type People = { members: AgencyMemberDTO[]; invites: AgencyInviteDTO[] };

function AgencyDetail({ slug, agency, appUrl, onEdit }: { slug: string; agency: AgencyDTO; appUrl: string; onEdit: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const base = `/api/w/${slug}/admin/agencies/${agency.id}`;
  const key = ["agency-people", slug, agency.id];
  const people = useQuery({ queryKey: key, queryFn: () => api<People>(base) });
  const [email, setEmail] = useState("");
  const [manager, setManager] = useState(false);
  const [sent, setSent] = useState<{ email: string; link: string; emailed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const signIn = `${appUrl}/a/${agency.slug}`;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    router.refresh();
  };

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ email: string; link: string; emailed: boolean }>(`${base}/invites`, {
        method: "POST",
        body: { email, manager },
      });
      setSent(r);
      setEmail("");
      setManager(false);
      toast.success(r.emailed ? `Invite emailed to ${r.email}` : "Invite created: copy the link below");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not invite.");
    } finally {
      setBusy(false);
    }
  }

  async function patch(userId: string, body: { manager?: boolean; active?: boolean }) {
    try {
      await api(`${base}/members/${userId}`, { method: "PATCH", body });
      toast.success("Saved");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    }
  }

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success("Copied"),
      () => toast.error("Copy failed"),
    );

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-12 shrink-0 items-center justify-center rounded-xl text-base font-bold text-white"
            style={{ backgroundColor: agency.color }}
          >
            {initials(agency.name)}
          </span>
          <div className="grid gap-1">
            <CardTitle className="flex items-center gap-2">
              {agency.name}
              {agency.active ? <StatusPill tone="success">On</StatusPill> : <StatusPill tone="neutral">Off</StatusPill>}
            </CardTitle>
            <CardDescription>{agency.emailDomains.map((d) => `@${d}`).join(", ")}</CardDescription>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={onEdit}>
          <PencilIcon /> Edit
        </Button>
      </CardHeader>
      <CardContent className="grid gap-6">
        <div className="grid gap-1.5">
          <Label htmlFor="agency-signin">Their sign-in page</Label>
          <div className="flex gap-2">
            <Input id="agency-signin" readOnly value={signIn} className="font-mono text-xs" />
            <Button type="button" variant="outline" size="sm" onClick={() => copy(signIn)}>
              <CopyIcon /> Copy
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Shows {agency.name}&apos;s name and colour. After signing in, its people land in their CRM portal.
          </p>
        </div>

        <form onSubmit={invite} className="grid gap-3 rounded-lg border p-4">
          <div className="flex items-center gap-2 font-medium">
            <UserPlusIcon className="size-4" /> Invite someone from {agency.name}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-60 flex-1 gap-1.5">
              <Label htmlFor="agency-invite-email">Their {agency.name} email</Label>
              <Input
                id="agency-invite-email"
                type="email"
                required
                value={email}
                placeholder={`name@${agency.emailDomains[0] ?? "agency.com"}`}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy || !agency.active}>
              <MailIcon /> Send invite
            </Button>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={manager} onChange={(e) => setManager(e.target.checked)} />
            <span>
              Agency manager
              <span className="block text-xs text-muted-foreground">
                Sees every lead sent to {agency.name} and shares them out to its writing agents.
              </span>
            </span>
          </label>
          {sent ? (
            <div className="grid gap-1.5 rounded-md bg-muted p-3 text-sm" role="status">
              <span>
                {sent.emailed ? `Emailed to ${sent.email}.` : `Email is not set up, so send ${sent.email} this link yourself:`}
              </span>
              <div className="flex gap-2">
                <Input readOnly aria-label="Agency invite link" value={sent.link} className="font-mono text-xs" />
                <Button type="button" size="sm" variant="outline" onClick={() => copy(sent.link)}>
                  <LinkIcon /> Copy
                </Button>
              </div>
            </div>
          ) : null}
        </form>

        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">People</h3>
            <Button asChild size="sm" variant="outline">
              <Link href={`/w/${slug}/crm/team`}>
                <KeyRoundIcon /> Give CRM keys
              </Link>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Once someone has joined, a CRM admin gives them the Writing Agent role and their private key under Closer CRM → Team
            and Access. Their portal opens with that key.
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="data-table w-full text-sm" data-testid="agency-people">
              <thead>
                <tr>
                  <th className="px-3 py-2 text-start font-medium">Name</th>
                  <th className="px-3 py-2 text-start font-medium">CRM</th>
                  <th className="px-3 py-2 text-start font-medium">Manager</th>
                  <th className="px-3 py-2 text-end font-medium">Access</th>
                </tr>
              </thead>
              <tbody>
                {people.data?.members.map((m) => (
                  <tr key={m.userId} className="border-t">
                    <td className="px-3 py-2">
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-muted-foreground">{m.email}</div>
                    </td>
                    <td className="px-3 py-2">
                      <StatusPill tone={CRM_STATUS[m.crm].tone}>{CRM_STATUS[m.crm].label}</StatusPill>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`${m.name} is an agency manager`}
                        checked={m.manager}
                        disabled={!m.active}
                        onChange={(e) => void patch(m.userId, { manager: e.target.checked })}
                      />
                    </td>
                    <td className="px-3 py-2 text-end">
                      {m.active ? (
                        <ConfirmButton
                          label="Turn off"
                          title={`Turn off ${m.name}'s access?`}
                          description="They are signed out everywhere and cannot sign in until you turn their access back on."
                          confirmLabel="Turn off"
                          destructive
                          onConfirm={() => patch(m.userId, { active: false })}
                        />
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => void patch(m.userId, { active: true })}>
                          Turn on
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {people.data?.invites.map((i) => (
                  <tr key={i.id} className="border-t text-muted-foreground">
                    <td className="px-3 py-2">
                      <div>{i.email}</div>
                      <div className="text-xs">Invited · link expires {new Date(i.expiresAt).toLocaleDateString()}</div>
                    </td>
                    <td className="px-3 py-2">—</td>
                    <td className="px-3 py-2">{i.manager ? "Yes" : "No"}</td>
                    <td className="px-3 py-2 text-end">
                      <ConfirmButton
                        label="Revoke"
                        title={`Revoke the invite to ${i.email}?`}
                        description="The link stops working."
                        confirmLabel="Revoke"
                        destructive
                        onConfirm={async () => {
                          await api(`${base}/invites/${i.id}`, { method: "DELETE" });
                          refresh();
                        }}
                      />
                    </td>
                  </tr>
                ))}
                {people.data && !people.data.members.length && !people.data.invites.length ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                      Nobody yet. Invite the agency&apos;s writing agents above.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
