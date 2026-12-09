"use client";

import type { HeadcountRow } from "@teamhub/core";
import { ROLE_LABEL, ROLES } from "@teamhub/core/permissions";
import { BuildingIcon, DownloadIcon, HouseIcon, PencilIcon, SearchXIcon, UsersIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import { MemberStatePill, RolePill } from "@/components/ui/status";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";

type Row = HeadcountRow & { editable: boolean };

const uniq = (xs: string[]) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));

export function Headcount({ slug, rows, canExport }: { slug: string; rows: Row[]; canExport: boolean }) {
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [location, setLocation] = useState("");
  const [dept, setDept] = useState("");
  const [campaign, setCampaign] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [editing, setEditing] = useState<Row | null>(null);
  const depts = useMemo(() => uniq(rows.flatMap((r) => r.departments)), [rows]);
  const campaigns = useMemo(() => uniq(rows.flatMap((r) => r.campaigns)), [rows]);

  const shown = rows.filter((r) => {
    const needle = q.trim().toLowerCase();
    if (needle && !`${r.name} ${r.email} ${r.extension ?? ""} ${r.jobTags.join(" ")}`.toLowerCase().includes(needle))
      return false;
    if (role && r.role !== role) return false;
    if (location && r.location !== location) return false;
    if (dept && !r.departments.includes(dept)) return false;
    if (campaign && !r.campaigns.includes(campaign)) return false;
    if (status && r.status !== status) return false;
    return true;
  });
  const wfh = shown.filter((r) => r.location === "WFH").length;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Input
          aria-label="Search people"
          placeholder="Search name, email, extension…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-60"
        />
        <NativeSelect className="w-auto min-w-36" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-auto min-w-36"
          aria-label="Location"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        >
          <option value="">Office and WFH</option>
          <option value="OFFICE">Office</option>
          <option value="WFH">Work from home</option>
        </NativeSelect>
        <NativeSelect className="w-auto min-w-36" aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">All departments</option>
          {depts.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-auto min-w-36"
          aria-label="Campaign"
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
        >
          <option value="">All campaigns</option>
          {campaigns.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </NativeSelect>
        <NativeSelect className="w-auto min-w-36" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="ACTIVE">Active</option>
          <option value="DEACTIVATED">Deactivated</option>
          <option value="">Everyone</option>
        </NativeSelect>
        {canExport ? (
          <Button asChild variant="outline" className="ms-auto">
            <a href={`/api/w/${slug}/admin/headcount/export`} download>
              <DownloadIcon /> Export CSV
            </a>
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-live="polite">
        <StatCard label={shown.length === 1 ? "Person" : "People"} icon={UsersIcon} value={shown.length} />
        <StatCard label="In office" icon={BuildingIcon} tone="info" value={shown.length - wfh} />
        <StatCard label="Working from home" icon={HouseIcon} tone="highlight" value={wfh} />
      </div>
      <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
        <table className="data-table zebra w-full text-sm" data-testid="headcount-table">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {["Name", "Role", "Location", "Extension", "Department", "Campaign", "Status", "Joined", ""].map((h) => (
                <th key={h} className="px-3 py-2 text-start font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.userId} className="border-t">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2 font-medium whitespace-nowrap">
                    <UserAvatar name={r.name} image={null} className="size-7 rounded-full" />
                    {r.name}
                  </div>
                  <div className="text-xs whitespace-nowrap text-muted-foreground">
                    {r.email}
                    {r.jobTags.length ? ` · ${r.jobTags.join(", ")}` : ""}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <RolePill role={r.role}>{ROLE_LABEL[r.role]}</RolePill>
                </td>
                <td className="px-3 py-2">
                  {r.location === "WFH" ? "WFH" : "Office"}
                  {r.sites.length ? <div className="text-xs text-muted-foreground">{r.sites.join(", ")}</div> : null}
                </td>
                <td className="px-3 py-2 tabular-nums">{r.extension ?? "—"}</td>
                <td className="px-3 py-2">{r.departments.join(", ") || "—"}</td>
                <td className="px-3 py-2">{r.campaigns.join(", ") || "—"}</td>
                <td className="px-3 py-2">
                  <MemberStatePill active={r.status === "ACTIVE"} />
                </td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.joinedOn}</td>
                <td className="px-3 py-2">
                  {r.editable ? (
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                      <PencilIcon />
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
            {shown.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-4">
                  <EmptyState compact icon={SearchXIcon} title="Nobody matches these filters." />
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {editing ? <EditProfile slug={slug} row={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function EditProfile({ slug, row, onClose }: { slug: string; row: Row; onClose: () => void }) {
  const router = useRouter();
  const [location, setLocation] = useState(row.location);
  const [extension, setExtension] = useState(row.extension ?? "");
  const [joinedOn, setJoinedOn] = useState(row.joinedOn);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {row.name}</DialogTitle>
        </DialogHeader>
        <form
          id="edit-profile"
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api(`/api/w/${slug}/admin/members/${row.userId}/profile`, {
                method: "PATCH",
                body: { location, extension, joinedOn },
              });
              router.refresh();
              onClose();
            } catch (err) {
              toast.error((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="hc-location">Location</Label>
            <NativeSelect id="hc-location" value={location} onChange={(e) => setLocation(e.target.value as Row["location"])}>
              <option value="OFFICE">Office</option>
              <option value="WFH">Work from home</option>
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hc-ext">Extension</Label>
            <Input id="hc-ext" inputMode="tel" value={extension} onChange={(e) => setExtension(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hc-joined">Joining date</Label>
            <Input id="hc-joined" type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} required />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-profile" disabled={busy}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
