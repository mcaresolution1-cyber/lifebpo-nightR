"use client";

import type { CrmMemberDTO } from "@teamhub/core";
import { CRM_ROLE_LABEL, type CrmRoleName } from "@teamhub/core/crm-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, KeyRoundIcon, MoreHorizontalIcon, UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi } from "./crm-api";
import { shortDate } from "./lead-ui";

interface Person {
  userId: string;
  name: string;
  email: string;
}
interface Team {
  id: string;
  name: string;
}

const STATUS_TONE: Record<CrmMemberDTO["status"], string> = {
  PENDING: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  ACTIVE: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  SUSPENDED: "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
  REVOKED: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
};
const STATUS_LABEL: Record<CrmMemberDTO["status"], string> = {
  PENDING: "Waiting for code",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  REVOKED: "Revoked",
};

/** Team and Access: grant CRM access with a one-time code, change roles and teams, suspend, revoke, reset. */
export function TeamAccess({ slug, role, people, teams }: { slug: string; role: CrmRoleName; people: Person[]; teams: Team[] }) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: keys.crm(slug, "members"),
    queryFn: () => crmApi<CrmMemberDTO[]>(`/api/w/${slug}/crm/members`),
  });
  const [code, setCode] = useState<{ name: string; code: string; expiresAt: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const grantable: CrmRoleName[] =
    role === "SUPER_ADMIN" ? ["CLOSER", "WRITER", "LEADER", "ADMIN", "SUPER_ADMIN"] : ["CLOSER", "WRITER"];
  const members = list.data ?? [];
  const leaders = members.filter((m) => m.role === "LEADER" && m.status !== "REVOKED");
  const has = new Set(members.filter((m) => m.status !== "REVOKED").map((m) => m.userId));
  const refresh = () => qc.invalidateQueries({ queryKey: keys.crm(slug, "members") });

  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      crmApi(`/api/w/${slug}/crm/members/${id}`, { method: "PATCH", body }),
    onSuccess: () => refresh(),
    onError: (e: Error) => toast.error(e.message),
  });

  async function newCode(m: CrmMemberDTO) {
    try {
      const r = await crmApi<{ code: string; expiresAt: string }>(`/api/w/${slug}/crm/members/${m.id}`, { method: "POST" });
      setCode({ name: m.name, ...r });
      void refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create a code.");
    }
  }

  return (
    <Page size="wide">
      <PageHeader
        title="Team and Access"
        description="Only people you add here can see the CRM. Each person gets their own one-time access code and then sets a personal PIN."
      >
        <Button onClick={() => setAdding(true)}>
          <UserPlusIcon /> Add person
        </Button>
      </PageHeader>

      <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
        <table className="data-table w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">Person</th>
              <th className="px-3 py-2 text-start font-medium">CRM role</th>
              <th className="px-3 py-2 text-start font-medium">Team</th>
              <th className="hidden px-3 py-2 text-start font-medium md:table-cell">Team Leader</th>
              <th className="px-3 py-2 text-start font-medium">Access</th>
              <th className="w-10 px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-t">
                <td className="px-3 py-2">
                  <p className="font-medium">{m.name}</p>
                  <p className="text-xs text-muted-foreground">{m.email}</p>
                </td>
                <td className="px-3 py-2">
                  {m.canManage && m.status !== "REVOKED" ? (
                    <NativeSelect
                      aria-label={`Role of ${m.name}`}
                      value={m.role}
                      onChange={(e) => patch.mutate({ id: m.id, body: { role: e.target.value } })}
                      className="h-8 w-auto"
                    >
                      {grantable.map((r) => (
                        <option key={r} value={r}>
                          {CRM_ROLE_LABEL[r]}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    CRM_ROLE_LABEL[m.role]
                  )}
                </td>
                <td className="px-3 py-2">
                  {m.canManage && m.status !== "REVOKED" ? (
                    <NativeSelect
                      aria-label={`Team of ${m.name}`}
                      value={m.teamId ?? ""}
                      onChange={(e) => patch.mutate({ id: m.id, body: { teamId: e.target.value || null } })}
                      className="h-8 w-auto"
                    >
                      <option value="">No team</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    (m.teamName ?? "—")
                  )}
                </td>
                <td className="hidden px-3 py-2 md:table-cell">
                  {m.canManage && m.status !== "REVOKED" && m.role !== "LEADER" ? (
                    <NativeSelect
                      aria-label={`Team Leader of ${m.name}`}
                      value={m.leaderId ?? ""}
                      onChange={(e) => patch.mutate({ id: m.id, body: { leaderId: e.target.value || null } })}
                      className="h-8 w-auto"
                    >
                      <option value="">None</option>
                      {leaders.map((l) => (
                        <option key={l.userId} value={l.userId}>
                          {l.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    (leaders.find((l) => l.userId === m.leaderId)?.name ?? "—")
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", STATUS_TONE[m.status])}>
                    {STATUS_LABEL[m.status]}
                  </span>
                  {m.locked ? (
                    <span className="ms-1 rounded bg-rose-100 px-1.5 py-0.5 text-xs font-medium text-rose-800">Locked</span>
                  ) : null}
                  {m.status === "PENDING" && m.codeExpiresAt ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">Code expires {shortDate(m.codeExpiresAt)}</p>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  {m.canManage ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`Manage ${m.name}`}>
                          <MoreHorizontalIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {m.status !== "REVOKED" ? (
                          <DropdownMenuItem onSelect={() => newCode(m)}>
                            <KeyRoundIcon /> New access code{m.locked ? " (unlock)" : ""}
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem
                          onSelect={() =>
                            crmApi(`/api/w/${slug}/crm/members/${m.id}/reset-password`, { method: "POST" })
                              .then(() => toast.success(`Password reset email sent to ${m.email}`))
                              .catch((e: Error) => toast.error(e.message))
                          }
                        >
                          Send password reset
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {m.status === "SUSPENDED" ? (
                          <DropdownMenuItem onSelect={() => patch.mutate({ id: m.id, body: { status: "ACTIVE" } })}>
                            Restore access
                          </DropdownMenuItem>
                        ) : m.status !== "REVOKED" ? (
                          <DropdownMenuItem onSelect={() => patch.mutate({ id: m.id, body: { status: "SUSPENDED" } })}>
                            Suspend
                          </DropdownMenuItem>
                        ) : null}
                        {m.status !== "REVOKED" ? (
                          <DropdownMenuItem
                            className="text-destructive"
                            onSelect={() => {
                              if (window.confirm(`Revoke ${m.name}'s CRM access? Their CRM sessions end now.`))
                                patch.mutate({ id: m.id, body: { status: "REVOKED" } });
                            }}
                          >
                            Revoke access
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <AddPerson
        open={adding}
        onClose={() => setAdding(false)}
        people={people.filter((p) => !has.has(p.userId))}
        roles={grantable}
        teams={teams}
        leaders={leaders}
        onGrant={async (body, name) => {
          const r = await crmApi<{ code: string; expiresAt: string }>(`/api/w/${slug}/crm/members`, { method: "POST", body });
          setAdding(false);
          setCode({ name, ...r });
          void refresh();
        }}
      />

      <Dialog open={!!code} onOpenChange={(o) => !o && setCode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Access code for {code?.name}</DialogTitle>
            <DialogDescription>
              Give this code to {code?.name} privately. It is shown only once, works only for their account, and expires{" "}
              {code ? new Date(code.expiresAt).toLocaleString() : ""}.
            </DialogDescription>
          </DialogHeader>
          <p className="rounded-md bg-muted p-4 text-center font-mono text-2xl tracking-widest select-all">{code?.code}</p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => code && navigator.clipboard.writeText(code.code).then(() => toast.success("Code copied"))}
            >
              <CopyIcon /> Copy
            </Button>
            <Button onClick={() => setCode(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function AddPerson({
  open,
  onClose,
  people,
  roles,
  teams,
  leaders,
  onGrant,
}: {
  open: boolean;
  onClose: () => void;
  people: Person[];
  roles: CrmRoleName[];
  teams: Team[];
  leaders: CrmMemberDTO[];
  onGrant: (body: Record<string, unknown>, name: string) => Promise<void>;
}) {
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<CrmRoleName>("CLOSER");
  const [teamId, setTeamId] = useState("");
  const [leaderId, setLeaderId] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a person to the CRM</DialogTitle>
          <DialogDescription>
            They must already be a member of this workspace (signed in with their company email).
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await onGrant(
                { userId, role, teamId: teamId || null, leaderId: leaderId || null },
                people.find((p) => p.userId === userId)?.name ?? "",
              );
              setUserId("");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not add them.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="crm-person">Person</Label>
            <NativeSelect id="crm-person" value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name} ({p.email})
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="crm-role">CRM role</Label>
            <NativeSelect id="crm-role" value={role} onChange={(e) => setRole(e.target.value as CrmRoleName)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {CRM_ROLE_LABEL[r]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="crm-team">Team</Label>
              <NativeSelect id="crm-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="crm-leader">Team Leader</Label>
              <NativeSelect
                id="crm-leader"
                value={leaderId}
                onChange={(e) => setLeaderId(e.target.value)}
                disabled={role === "LEADER"}
              >
                <option value="">None</option>
                {leaders.map((l) => (
                  <option key={l.userId} value={l.userId}>
                    {l.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !userId}>
              Grant access and create code
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
