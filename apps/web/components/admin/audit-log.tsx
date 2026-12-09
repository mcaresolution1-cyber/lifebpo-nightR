"use client";

import type { AuditEventDTO } from "@teamhub/core";
import { DownloadIcon, ShieldCheckIcon, ShieldAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";

type Page = { events: AuditEventDTO[]; hasMore: boolean };

const AREAS = [
  ["", "All actions"],
  ["member.", "Members"],
  ["invite.", "Invites"],
  ["team.", "Teams"],
  ["permissions.", "Permissions"],
  ["security.", "Security settings"],
  ["channel.", "Channels"],
  ["message.", "Messages"],
  ["headcount.", "Headcount"],
  ["audit.", "Audit log"],
  ["retention.", "Retention"],
  ["workspace.", "Workspace"],
] as const;

function details(e: AuditEventDTO): string {
  const m = e.meta;
  return Object.entries(m)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" · ");
}

export function AuditLog({
  slug,
  initial,
  people,
  canExport,
}: {
  slug: string;
  initial: Page;
  people: { userId: string; name: string }[];
  canExport: boolean;
}) {
  const [events, setEvents] = useState(initial.events);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [filter, setFilter] = useState({ action: "", actorId: "", from: "", to: "" });
  const [loading, setLoading] = useState(false);
  const [chain, setChain] = useState<{ intact: boolean; count: number } | null>(null);
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams({ ...filter, ...extra }).toString();

  async function load(more: boolean) {
    setLoading(true);
    try {
      const page = await api<Page>(`/api/w/${slug}/admin/audit?${qs(more ? { before: events.at(-1)?.id ?? "" } : {})}`);
      setEvents(more ? [...events, ...page.events] : page.events);
      setHasMore(page.hasMore);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-4">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load(false);
        }}
      >
        <NativeSelect
          className="w-auto min-w-40"
          aria-label="Area"
          value={filter.action}
          onChange={(e) => setFilter({ ...filter, action: e.target.value })}
        >
          {AREAS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-auto min-w-40"
          aria-label="Person"
          value={filter.actorId}
          onChange={(e) => setFilter({ ...filter, actorId: e.target.value })}
        >
          <option value="">Anyone</option>
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        <Input
          type="date"
          aria-label="From"
          value={filter.from}
          onChange={(e) => setFilter({ ...filter, from: e.target.value })}
          className="w-40"
        />
        <Input
          type="date"
          aria-label="To"
          value={filter.to}
          onChange={(e) => setFilter({ ...filter, to: e.target.value })}
          className="w-40"
        />
        <Button type="submit" disabled={loading}>
          Filter
        </Button>
        <div className="ms-auto flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              try {
                setChain(await api(`/api/w/${slug}/admin/audit/verify`));
              } catch (e) {
                toast.error((e as Error).message);
              }
            }}
          >
            Check integrity
          </Button>
          {canExport ? (
            <Button asChild variant="outline">
              <a href={`/api/w/${slug}/admin/audit/export?${qs()}`} download>
                <DownloadIcon /> Export CSV
              </a>
            </Button>
          ) : null}
        </div>
      </form>
      {chain ? (
        <p role="status" className={`flex items-center gap-2 text-sm ${chain.intact ? "text-success" : "text-destructive"}`}>
          {chain.intact ? <ShieldCheckIcon className="size-4" /> : <ShieldAlertIcon className="size-4" />}
          {chain.intact
            ? `All ${chain.count} entries are intact.`
            : "The chain is broken: an entry was changed outside the app. Restore from a backup and investigate."}
        </p>
      ) : null}
      <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
        <table className="data-table zebra w-full text-sm" data-testid="audit-table">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {["When", "Action", "By", "Details", "IP"].map((h) => (
                <th key={h} className="px-3 py-2 text-start font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="border-t align-top">
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">{new Date(e.createdAt).toLocaleString()}</td>
                <td className="px-3 py-2 font-mono text-xs">{e.action}</td>
                <td className="px-3 py-2">{e.actorName ?? (e.actorId ? "Former member" : "System")}</td>
                <td className="max-w-md px-3 py-2 text-xs break-words text-muted-foreground">
                  {e.targetType ? `${e.targetType} ${e.targetId ?? ""} · ` : ""}
                  {details(e)}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums">{e.ip ?? ""}</td>
              </tr>
            ))}
            {events.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  No entries match.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {hasMore ? (
        <Button variant="outline" className="justify-self-center" disabled={loading} onClick={() => void load(true)}>
          Load older entries
        </Button>
      ) : null}
    </div>
  );
}
