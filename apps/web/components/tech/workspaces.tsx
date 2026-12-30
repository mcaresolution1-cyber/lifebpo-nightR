"use client";

import type { TechWorkspaceRow } from "@teamhub/core";
import { ExternalLinkIcon, PlusIcon, SettingsIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SuperAdminCrown } from "@/components/ui/status";
import { api } from "@/lib/chat/api-client";
import { type DeliveredInvite, InviteLinkNotice } from "./invite-link";

const toSlug = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export function TechWorkspaces({ initial }: { initial: TechWorkspaceRow[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; slug: string; invite: DeliveredInvite | null } | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ workspace: { name: string; slug: string }; invite: DeliveredInvite | null }>("/api/tech/workspaces", {
        method: "POST",
        body: { name, slug, superAdminEmail: email },
      });
      setCreated({ ...r.workspace, invite: r.invite });
      setName("");
      setSlug("");
      setSlugEdited(false);
      setEmail("");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Create a workspace</CardTitle>
          <CardDescription>
            A workspace starts empty. Invite its first Super Admin here: they create their account from the link and set up
            everything else.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form
            className="grid gap-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="ws-name">Name</Label>
              <Input
                id="ws-name"
                value={name}
                required
                placeholder="Life BPO Karachi"
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slugEdited) setSlug(toSlug(e.target.value));
                }}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ws-slug">URL</Label>
              <div className="flex items-center rounded-md border bg-background ps-2 text-sm focus-within:ring-2 focus-within:ring-ring">
                <span className="text-muted-foreground">/w/</span>
                <input
                  id="ws-slug"
                  className="h-9 min-w-0 flex-1 bg-transparent px-1 outline-none"
                  value={slug}
                  required
                  placeholder="lifebpo-karachi"
                  onChange={(e) => {
                    setSlug(e.target.value);
                    setSlugEdited(true);
                  }}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="ws-owner">First Super Admin (optional)</Label>
              <Input
                id="ws-owner"
                type="email"
                value={email}
                placeholder="name@company.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy}>
              <PlusIcon aria-hidden /> {busy ? "Creating…" : "Create workspace"}
            </Button>
          </form>
          <FormMessage message={error} />
          {created ? (
            <div className="grid gap-2">
              <p role="status" className="text-sm">
                <strong>{created.name}</strong> was created at /w/{created.slug}.
              </p>
              {created.invite ? <InviteLinkNotice invite={created.invite} /> : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>All workspaces ({initial.length})</CardTitle>
          <CardDescription>
            You are not a member of any of them, so you never appear in their people lists or chats.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {initial.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="tech-workspaces">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pe-3 text-start font-medium">Workspace</th>
                    <th className="py-2 pe-3 text-start font-medium">People</th>
                    <th className="py-2 pe-3 text-start font-medium">Super Admins</th>
                    <th className="py-2 pe-3 text-start font-medium">Created</th>
                    <th className="py-2 text-end font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {initial.map((w) => (
                    <tr key={w.id} className="border-t align-top" data-testid={`tech-ws-${w.slug}`}>
                      <td className="py-2.5 pe-3">
                        <Link href={`/tech/w/${w.slug}`} className="font-medium hover:underline">
                          {w.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">/w/{w.slug}</span>
                      </td>
                      <td className="py-2.5 pe-3 whitespace-nowrap">
                        <UsersIcon className="me-1 inline size-3.5 text-muted-foreground" aria-hidden />
                        {w.members}
                      </td>
                      <td className="py-2.5 pe-3">
                        {w.superAdmins.length || w.pendingSuperAdmins.length ? (
                          <ul className="grid gap-0.5">
                            {w.superAdmins.map((s) => (
                              <li key={s.userId} className="flex items-center gap-1.5">
                                <SuperAdminCrown label="Super Admin" /> {s.name}{" "}
                                <span className="text-xs text-muted-foreground">{s.email}</span>
                              </li>
                            ))}
                            {w.pendingSuperAdmins.map((e) => (
                              <li key={e} className="text-xs text-muted-foreground">
                                {e} (invited)
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-xs text-warning">None yet</span>
                        )}
                      </td>
                      <td className="py-2.5 pe-3 whitespace-nowrap text-muted-foreground">
                        {new Date(w.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                      </td>
                      <td className="py-2.5 text-end whitespace-nowrap">
                        <div className="inline-flex gap-2">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/tech/w/${w.slug}`}>
                              <SettingsIcon aria-hidden /> Manage
                            </Link>
                          </Button>
                          <Button asChild size="sm" variant="outline">
                            <a href={`/w/${w.slug}/admin`}>
                              <ExternalLinkIcon aria-hidden /> Admin console
                            </a>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState compact title="No workspaces yet" description="Create the first one above." />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
