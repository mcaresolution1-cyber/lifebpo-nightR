"use client";

import { SearchXIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { AdminChannelDTO } from "@teamhub/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, ArchiveRestoreIcon, HashIcon, LockIcon, PlusIcon, SearchIcon, UserPlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PeoplePicker } from "@/components/chat/people-picker";
import { Segmented } from "@/components/ops/common";
import type { ShellMember } from "@/components/shell/types";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/chat/api-client";
import { cn } from "@/lib/utils";

type Filter = "all" | "PUBLIC" | "PRIVATE" | "archived";

interface MemberRow {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: "ADMIN" | "MEMBER";
}

export function ChannelsAdmin({ slug, channels, people }: { slug: string; channels: AdminChannelDTO[]; people: ShellMember[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<AdminChannelDTO | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return channels.filter(
      (c) =>
        (filter === "archived" ? c.archived : !c.archived && (filter === "all" || c.visibility === filter)) &&
        (!q || c.name.toLowerCase().includes(q) || (c.purpose ?? "").toLowerCase().includes(q)),
    );
  }, [channels, query, filter]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-72">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 start-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search channels and groups"
            aria-label="Search channels and groups"
            className="ps-8"
          />
        </div>
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "PUBLIC", label: "Channels" },
            { value: "PRIVATE", label: "Private groups" },
            { value: "archived", label: "Archived" },
          ]}
          className="overflow-x-auto"
        />
        <Button className="sm:ms-auto" onClick={() => setCreating(true)}>
          <PlusIcon /> New channel or group
        </Button>
      </div>

      <section aria-label="Channels and groups" className="overflow-hidden rounded-xl border bg-card shadow-card">
        {shown.length === 0 ? (
          <div className="p-4">
            <EmptyState compact icon={SearchXIcon} title="Nothing matches." />
          </div>
        ) : (
          <ul className="divide-y">
            {shown.map((c) => (
              <li key={c.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    {c.visibility === "PRIVATE" ? (
                      <LockIcon className="size-4" aria-hidden />
                    ) : (
                      <HashIcon className="size-4" aria-hidden />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{c.name}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        {c.visibility === "PRIVATE" ? "Private group" : "Channel"}
                      </span>
                      {c.archived ? (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Archived</span>
                      ) : null}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {c.memberCount} {c.memberCount === 1 ? "member" : "members"}
                      {c.adminNames.length ? ` · Admins: ${c.adminNames.join(", ")}` : ""}
                    </p>
                  </div>
                </div>
                <Button variant="outline" size="sm" className="self-start sm:self-auto" onClick={() => setManaging(c)}>
                  Manage<span className="sr-only"> {c.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateDialog slug={slug} people={people} open={creating} onOpenChange={setCreating} onCreated={() => router.refresh()} />
      {managing ? (
        <ManageDialog
          key={managing.id}
          slug={slug}
          channel={managing}
          people={people}
          onClose={() => {
            setManaging(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function CreateDialog({
  slug,
  people,
  open,
  onOpenChange,
  onCreated,
}: {
  slug: string;
  people: ShellMember[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [visibility, setVisibility] = useState<"PUBLIC" | "PRIVATE">("PRIVATE");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [adminIds, setAdminIds] = useState<string[]>([]);
  const [joinAsAdmin, setJoinAsAdmin] = useState(true);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const reset = () => {
    setName("");
    setPurpose("");
    setVisibility("PRIVATE");
    setMemberIds([]);
    setAdminIds([]);
    setJoinAsAdmin(true);
    setError(undefined);
  };
  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(undefined);
    try {
      await api(`/api/w/${slug}/admin/channels`, {
        method: "POST",
        body: { name, purpose, visibility, memberIds, adminIds: adminIds.filter((id) => memberIds.includes(id)), joinAsAdmin },
      });
      toast.success(visibility === "PRIVATE" ? "Private group created." : "Channel created.");
      close(false);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create it.");
    } finally {
      setPending(false);
    }
  }

  const chosen = people.filter((p) => memberIds.includes(p.userId));
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New channel or group</DialogTitle>
          <DialogDescription>
            Private groups are visible only to their members. Channel admins can add and remove people.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <Segmented
            label="Type"
            value={visibility}
            onChange={setVisibility}
            options={[
              { value: "PRIVATE", label: "Private group" },
              { value: "PUBLIC", label: "Public channel" },
            ]}
            className="w-full"
          />
          <div className="grid gap-1.5">
            <Label htmlFor="ch-name">Name</Label>
            <Input id="ch-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ch-purpose">Purpose (optional)</Label>
            <Input id="ch-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={250} />
          </div>
          <div className="grid gap-1.5">
            <Label>Members</Label>
            <PeoplePicker members={people} selected={memberIds} onChange={setMemberIds} label="Search people to add" />
          </div>
          {chosen.length ? (
            <fieldset className="grid gap-2">
              <legend className="mb-1.5 text-sm font-medium">Admins (can add and remove people)</legend>
              <div className="flex flex-wrap gap-2">
                {chosen.map((p) => {
                  const on = adminIds.includes(p.userId);
                  return (
                    <button
                      key={p.userId}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setAdminIds((s) => (on ? s.filter((x) => x !== p.userId) : [...s, p.userId]))}
                      className={cn(
                        "rounded-full border px-3 py-1 text-sm transition-colors",
                        on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={joinAsAdmin} onChange={(e) => setJoinAsAdmin(e.target.checked)} className="size-4" />
            Add me as an admin
          </label>
          <FormMessage message={error} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || name.trim().length < 2}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ManageDialog({
  slug,
  channel,
  people,
  onClose,
}: {
  slug: string;
  channel: AdminChannelDTO;
  people: ShellMember[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const key = ["admin-channel-members", slug, channel.id];
  const members = useQuery({
    queryKey: key,
    queryFn: () => api<MemberRow[]>(`/api/w/${slug}/conversations/${channel.id}/members`),
  });
  const [adding, setAdding] = useState<string[]>([]);
  const [archived, setArchived] = useState(channel.archived);
  const [busy, setBusy] = useState(false);
  const list = members.data ?? [];
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const base = `/api/w/${slug}/conversations/${channel.id}/members`;

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {channel.visibility === "PRIVATE" ? (
              <LockIcon className="size-4" aria-hidden />
            ) : (
              <HashIcon className="size-4" aria-hidden />
            )}
            {channel.name}
          </DialogTitle>
          <DialogDescription>
            {channel.visibility === "PRIVATE" ? "Private group" : "Public channel"}
            {channel.createdBy ? ` · created by ${channel.createdBy}` : ""}. Changes you make here are written to the audit log.
          </DialogDescription>
        </DialogHeader>

        {!archived ? (
          <section aria-labelledby="add-title" className="grid gap-2">
            <h3 id="add-title" className="text-sm font-medium">
              Add people
            </h3>
            <PeoplePicker
              members={people}
              selected={adding}
              onChange={setAdding}
              exclude={list.map((m) => m.userId)}
              label="Search people to add"
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={!adding.length || busy}
                onClick={() =>
                  run(async () => {
                    await api(base, { method: "POST", body: { userIds: adding } });
                    setAdding([]);
                  }, "People added.")
                }
              >
                <UserPlusIcon /> Add {adding.length || ""}
              </Button>
            </div>
          </section>
        ) : null}

        <section aria-labelledby="members-title" className="grid gap-2">
          <h3 id="members-title" className="text-sm font-medium">
            {list.length} {list.length === 1 ? "member" : "members"}
          </h3>
          <ul className="divide-y rounded-md border">
            {list.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <UserAvatar name={m.name} image={m.image} className="size-7 rounded-full" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {m.name}
                    {m.role === "ADMIN" ? <span className="ms-2 text-xs font-normal text-primary">Admin</span> : null}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{m.email}</span>
                </span>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || archived}
                    onClick={() =>
                      run(
                        () => api(`${base}/${m.userId}`, { method: "PATCH", body: { admin: m.role !== "ADMIN" } }),
                        m.role === "ADMIN" ? "Admin removed." : "Made admin.",
                      )
                    }
                  >
                    {m.role === "ADMIN" ? "Remove admin" : "Make admin"}
                    <span className="sr-only"> {m.name}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={busy || archived}
                    onClick={() => run(() => api(`${base}/${m.userId}`, { method: "DELETE" }), `${m.name} removed.`)}
                  >
                    Remove<span className="sr-only"> {m.name}</span>
                  </Button>
                </div>
              </li>
            ))}
            {members.isLoading ? <li className="px-3 py-4 text-center text-sm text-muted-foreground">Loading…</li> : null}
          </ul>
        </section>

        <DialogFooter className="sm:justify-between">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(
                async () => {
                  await api(`/api/w/${slug}/admin/channels/${channel.id}`, { method: "PATCH", body: { archived: !archived } });
                  setArchived(!archived);
                },
                archived ? "Unarchived." : "Archived.",
              )
            }
          >
            {archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />} {archived ? "Unarchive" : "Archive"}
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
