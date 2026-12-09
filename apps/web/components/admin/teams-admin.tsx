"use client";

import { NetworkIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { TeamDTO } from "@teamhub/core";
import { CrownIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";

const KINDS = [
  { kind: "DEPARTMENT", label: "Departments", one: "department" },
  { kind: "LOCATION", label: "Sites", one: "site" },
  { kind: "CAMPAIGN", label: "Campaigns", one: "campaign" },
] as const;

interface Person {
  userId: string;
  name: string;
  email: string;
}

export function TeamsAdmin({ slug, teams, people }: { slug: string; teams: TeamDTO[]; people: Person[] }) {
  const router = useRouter();
  const call = async (path: string, method: string, body?: unknown) => {
    try {
      await api(`/api/w/${slug}/admin/teams${path}`, { method, body });
      router.refresh();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };
  return (
    <div className="grid gap-6">
      {KINDS.map((k) => (
        <section key={k.kind} aria-labelledby={`kind-${k.kind}`} className="grid gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 id={`kind-${k.kind}`} className="font-semibold">
              {k.label}
            </h3>
            <NewTeam label={`New ${k.one}`} onCreate={(name) => call("", "POST", { kind: k.kind, name })} />
          </div>
          {teams.filter((t) => t.kind === k.kind).length === 0 ? (
            <EmptyState compact icon={NetworkIcon} title={`No ${k.label.toLowerCase()} yet`} />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {teams
                .filter((t) => t.kind === k.kind)
                .map((t) => (
                  <TeamCard key={t.id} team={t} people={people} call={call} />
                ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function NewTeam({ label, onCreate }: { label: string; onCreate: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PlusIcon /> {label}
      </Button>
    );
  return (
    <form
      className="flex gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onCreate(name)) {
          setName("");
          setOpen(false);
        }
      }}
    >
      <Input autoFocus aria-label={`${label} name`} value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-48" />
      <Button size="sm" type="submit" disabled={!name.trim()}>
        Add
      </Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}

function TeamCard({
  team,
  people,
  call,
}: {
  team: TeamDTO;
  people: Person[];
  call: (path: string, method: string, body?: unknown) => Promise<boolean>;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(team.name);
  const [adding, setAdding] = useState("");
  const inTeam = new Set(team.members.map((m) => m.userId));
  const candidates = people.filter((p) => !inTeam.has(p.userId));
  return (
    <Card data-testid="team-card">
      <CardHeader className="flex flex-row items-center gap-2">
        {renaming ? (
          <form
            className="flex flex-1 gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await call(`/${team.id}`, "PATCH", { name })) setRenaming(false);
            }}
          >
            <Input autoFocus aria-label="Team name" value={name} onChange={(e) => setName(e.target.value)} className="h-8" />
            <Button size="sm" type="submit">
              Save
            </Button>
          </form>
        ) : (
          <CardTitle className="min-w-0 flex-1 truncate">{team.name}</CardTitle>
        )}
        <Button size="icon-sm" variant="ghost" aria-label={`Rename ${team.name}`} onClick={() => setRenaming((r) => !r)}>
          <PencilIcon />
        </Button>
        <ConfirmButton
          label={<Trash2Icon />}
          ariaLabel={`Delete ${team.name}`}
          title={`Delete ${team.name}?`}
          description="People stay in the workspace; only this grouping is removed."
          confirmLabel="Delete team"
          destructive
          onConfirm={async () => void (await call(`/${team.id}`, "DELETE"))}
        />
      </CardHeader>
      <CardContent className="grid gap-2">
        <ul className="grid gap-1 text-sm">
          {team.members.map((m) => (
            <li key={m.userId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {m.name} {m.isLead ? <span className="text-xs text-muted-foreground">· Lead</span> : null}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={m.isLead ? `${m.name} is no longer lead` : `Make ${m.name} lead`}
                aria-pressed={m.isLead}
                onClick={() => void call(`/${team.id}/members`, "POST", { userIds: [m.userId], isLead: !m.isLead })}
              >
                <CrownIcon className={m.isLead ? "text-amber-500" : undefined} />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${m.name} from ${team.name}`}
                onClick={() => void call(`/${team.id}/members`, "DELETE", { userId: m.userId })}
              >
                <XIcon />
              </Button>
            </li>
          ))}
          {team.members.length === 0 ? <li className="text-muted-foreground">Nobody yet.</li> : null}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (adding && (await call(`/${team.id}/members`, "POST", { userIds: [adding] }))) setAdding("");
          }}
        >
          <NativeSelect aria-label={`Add someone to ${team.name}`} value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Add someone…</option>
            {candidates.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name} ({p.email})
              </option>
            ))}
          </NativeSelect>
          <Button size="sm" type="submit" disabled={!adding}>
            Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
