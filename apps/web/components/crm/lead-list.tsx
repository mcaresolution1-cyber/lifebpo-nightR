"use client";

import { type CrmRoleName, LEAD_STATUS_LABEL, LEAD_STATUSES, type LeadSummaryDTO, money } from "@teamhub/core/crm-types";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { DownloadIcon, FileTextIcon, HandshakeIcon, InboxIcon, PhoneCallIcon, SearchIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi, crmDownload } from "./crm-api";
import { LeadDrawer } from "./lead-drawer";
import { dateTime, shortDate, StatusBadge } from "./lead-ui";

export type ListView = "all" | "closed" | "queue" | "mine" | "pool" | "agency";

type Page_ = { leads: LeadSummaryDTO[]; nextCursor: string | null };
type People = {
  writers: { userId: string; name: string }[];
  closers: { userId: string; name: string }[];
  agencies?: { id: string; name: string }[];
};

const TITLES: Record<ListView, { title: string; description: string }> = {
  all: { title: "Applications", description: "Every application you can see, except closed deals." },
  closed: { title: "Closed Deals", description: "Deals that closed. Credit goes to the original closer." },
  queue: { title: "My Queue", description: "Leads assigned to you: due follow-ups first, then the oldest." },
  pool: {
    title: "Waiting to be shared out",
    description: "Leads sent to your agency that no writing agent has yet. Open one to assign it.",
  },
  agency: { title: "All agency leads", description: "Every open lead with your agency and who is working it." },
  mine: {
    title: "My Leads",
    description: "Applications you opened. After you submit, you see their status until review returns one to you.",
  },
};

/** Opens the lead drawer from ?lead=… (also how notification and chat-card links open a lead). */
export function useLeadParam() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const open = params.get("lead");
  const set = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("lead", id);
    else next.delete("lead");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return [open, set] as const;
}

export function LeadList({ slug, view, role }: { slug: string; view: ListView; role: CrmRoleName }) {
  const [open, setOpen] = useLeadParam();
  const reviewer = role === "ADMIN" || role === "SUPER_ADMIN" || role === "LEADER";
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("");
  const [closerId, setCloserId] = useState("");
  const [writerId, setWriterId] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [full, setFull] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);

  // The agency manager's "all agency leads" is the general list, which the server limits to the agency.
  const filters = { view: view === "agency" ? "all" : view, q: debounced, status, closerId, writerId, agencyId, from, to };
  const list = useInfiniteQuery({
    queryKey: keys.crm(slug, "leads", filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams(
        Object.entries({ ...filters, cursor: pageParam ?? "" }).filter(([, v]) => v) as [string, string][],
      );
      return crmApi<Page_>(`/api/w/${slug}/crm/leads?${qs}`);
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const people = useQuery({
    queryKey: keys.crm(slug, "people"),
    queryFn: () => crmApi<People>(`/api/w/${slug}/crm/people`),
    enabled: reviewer,
    staleTime: 60_000,
  });
  const leads = list.data?.pages.flatMap((p) => p.leads) ?? [];
  const canDownload = reviewer;
  const { title, description } = TITLES[view];

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function download() {
    try {
      await crmDownload(`/api/w/${slug}/crm/export`, { ids: [...selected], includeSensitive: full }, "leads.csv");
      toast.success(`Downloaded ${selected.size} ${selected.size === 1 ? "lead" : "leads"}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download failed.");
    }
  }

  return (
    <Page size="wide">
      <PageHeader title={title} description={description}>
        {view === "pool" || view === "agency" ? (
          <div className="flex gap-1" role="group" aria-label="Agency leads">
            <Button asChild size="sm" variant={view === "pool" ? "default" : "outline"}>
              <Link href={`/w/${slug}/crm/agency`}>To share out</Link>
            </Button>
            <Button asChild size="sm" variant={view === "agency" ? "default" : "outline"}>
              <Link href={`/w/${slug}/crm/agency?all=1`}>All open</Link>
            </Button>
          </div>
        ) : null}
        {canDownload && selected.size ? (
          <>
            {role === "SUPER_ADMIN" ? (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
                Include full SSN and bank numbers
              </label>
            ) : null}
            <Button size="sm" onClick={download}>
              <DownloadIcon /> Download CSV ({selected.size})
            </Button>
          </>
        ) : null}
      </PageHeader>

      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-56 flex-1">
          <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search by lead ID, client or carrier"
            placeholder="Search lead ID, client or carrier"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="ps-8"
          />
        </div>
        {view !== "closed" ? (
          <NativeSelect aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
            <option value="">All statuses</option>
            {LEAD_STATUSES.filter((s) => s !== "DEAL_CLOSED" || view === "mine").map((s) => (
              <option key={s} value={s}>
                {LEAD_STATUS_LABEL[s]}
              </option>
            ))}
            <option value="RETURNED">Returned</option>
          </NativeSelect>
        ) : null}
        {reviewer && view !== "mine" ? (
          <>
            <NativeSelect aria-label="Closer" value={closerId} onChange={(e) => setCloserId(e.target.value)} className="w-auto">
              <option value="">All closers</option>
              {people.data?.closers.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
            {people.data?.agencies?.length && view !== "queue" ? (
              <NativeSelect aria-label="Agency" value={agencyId} onChange={(e) => setAgencyId(e.target.value)} className="w-auto">
                <option value="">Our team and agencies</option>
                <option value="none">Our team only</option>
                {people.data.agencies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            {view !== "queue" ? (
              <NativeSelect
                aria-label="Filter by writing agent"
                value={writerId}
                onChange={(e) => setWriterId(e.target.value)}
                className="w-auto"
              >
                <option value="">All writing agents</option>
                <option value="none">Unassigned</option>
                {people.data?.writers.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
          </>
        ) : null}
        <Input aria-label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
        <Input aria-label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" />
      </div>

      <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
        <table className="data-table zebra w-full text-sm">
          <thead>
            <tr>
              {canDownload ? (
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={leads.length > 0 && leads.every((l) => selected.has(l.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(leads.map((l) => l.id)) : new Set())}
                  />
                </th>
              ) : null}
              <th className="px-3 py-2 text-start font-medium">Lead ID</th>
              <th className="px-3 py-2 text-start font-medium">Client</th>
              <th className="px-3 py-2 text-start font-medium">Status</th>
              <th className="hidden px-3 py-2 text-start font-medium md:table-cell">Closer → Writer</th>
              <th className="hidden px-3 py-2 text-start font-medium lg:table-cell">Carrier</th>
              <th className="hidden px-3 py-2 text-end font-medium lg:table-cell">Premium</th>
              <th className="px-3 py-2 text-start font-medium">
                {view === "closed" ? "Closed" : view === "queue" ? "Follow-up" : "Updated"}
              </th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr
                key={l.id}
                className={cn("cursor-pointer border-t", open === l.id && "!bg-primary/12")}
                onClick={() => setOpen(l.id)}
              >
                {canDownload ? (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${l.id}`}
                      checked={selected.has(l.id)}
                      onChange={() => toggle(l.id)}
                    />
                  </td>
                ) : null}
                <td className="px-3 py-2 font-mono text-xs">
                  <button type="button" className="inline-flex items-center gap-2 hover:underline" onClick={() => setOpen(l.id)}>
                    <FileTextIcon className="size-4 text-muted-foreground" aria-hidden />
                    {l.id}
                  </button>
                </td>
                <td className="max-w-48 truncate px-3 py-2">
                  {l.clientName || <span className="text-muted-foreground">Unnamed</span>}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge lead={l} />
                </td>
                <td className="hidden px-3 py-2 md:table-cell">
                  {l.closer.name} → {l.writer?.name ?? <span className="text-muted-foreground">{l.agency ? "Queue" : "—"}</span>}
                  {l.agency ? <span className="ms-1 text-xs text-muted-foreground">({l.agency.name})</span> : null}
                </td>
                <td className="hidden px-3 py-2 lg:table-cell">{l.carrier ?? "—"}</td>
                <td className="hidden px-3 py-2 text-end tabular-nums lg:table-cell">
                  {l.monthlyPremiumCents != null ? money(l.monthlyPremiumCents) : "—"}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {view === "closed"
                    ? shortDate(l.closedAt)
                    : view === "queue"
                      ? dateTime(l.followUpAt ?? l.assignedAt)
                      : dateTime(l.updatedAt)}
                </td>
              </tr>
            ))}
            {!list.isLoading && leads.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-4">
                  {list.error ? (
                    <p className="py-6 text-center text-muted-foreground">{list.error.message}</p>
                  ) : (
                    <EmptyState
                      icon={view === "closed" ? HandshakeIcon : view === "queue" ? PhoneCallIcon : InboxIcon}
                      title={
                        view === "closed"
                          ? "No closed deals yet"
                          : view === "queue"
                            ? "Your queue is clear"
                            : "No applications here yet"
                      }
                      description={
                        view === "closed"
                          ? "Deals appear here on the business day they are marked Deal Closed."
                          : view === "queue"
                            ? "Applications assigned to you for review or follow-up show up here."
                            : "Try other filters, or wait for new applications to arrive."
                      }
                    />
                  )}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {list.hasNextPage ? (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
            Load more
          </Button>
        </div>
      ) : null}
      {open ? <LeadDrawer slug={slug} id={open} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}
