"use client";

import { type CrmRoleName, type LeadSummaryDTO, money } from "@teamhub/core/crm-types";
import { useQuery } from "@tanstack/react-query";
import { BellIcon, PlusIcon, UserCheckIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/ui/page";
import { keys } from "@/lib/chat/keys";
import { crmApi } from "./crm-api";
import { LeadDrawer } from "./lead-drawer";
import { useLeadParam } from "./lead-list";
import { dateTime, StatusBadge } from "./lead-ui";

interface OverviewDTO {
  today: string;
  cards: { all: number; ready: number; verified: number; followUps: number };
  live: { activeClosers: number; unassigned: number };
  latest: LeadSummaryDTO[];
}

export function CrmOverview({ slug, role }: { slug: string; role: CrmRoleName }) {
  const [open, setOpen] = useLeadParam();
  const q = useQuery({
    queryKey: keys.crm(slug, "overview"),
    queryFn: () => crmApi<OverviewDTO>(`/api/w/${slug}/crm/overview`),
    refetchInterval: 60_000,
  });
  const d = q.data;
  const cards = [
    { label: "All leads", value: d?.cards.all },
    { label: "Ready to review", value: d?.cards.ready },
    { label: "Verified", value: d?.cards.verified },
    { label: "Follow-ups", value: d?.cards.followUps },
  ];
  return (
    <Page size="wide">
      <PageHeader title="Overview" description="Live view of the applications you can see.">
        {role !== "WRITER" ? (
          <Button asChild className="bg-emerald-700 text-white hover:bg-emerald-700/90">
            <Link href={`/w/${slug}/crm/new`}>
              <PlusIcon /> New application
            </Link>
          </Button>
        ) : null}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">{c.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{c.value ?? "—"}</p>
          </div>
        ))}
      </div>
      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-slate-900 px-4 py-2.5 text-sm text-slate-100"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-2">
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
          Live
        </span>
        <span className="inline-flex items-center gap-1.5">
          <UsersIcon className="size-4" /> {d?.live.activeClosers ?? 0} active closers (last 15 min)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <UserCheckIcon className="size-4" /> {d?.live.unassigned ?? 0} reviews waiting for a writing agent
        </span>
        <span className="inline-flex items-center gap-1.5">
          <BellIcon className="size-4" /> {d?.cards.followUps ?? 0} follow-ups open
        </span>
      </div>
      <section className="grid gap-2">
        <h2 className="text-sm font-semibold">Latest applications</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">Lead ID</th>
                <th className="px-3 py-2 text-start font-medium">Client</th>
                <th className="px-3 py-2 text-start font-medium">Status</th>
                <th className="hidden px-3 py-2 text-start font-medium md:table-cell">Closer → Writer</th>
                <th className="hidden px-3 py-2 text-end font-medium md:table-cell">Premium</th>
                <th className="px-3 py-2 text-start font-medium">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {d?.latest.map((l) => (
                <tr key={l.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpen(l.id)}>
                  <td className="px-3 py-2 font-mono text-xs">{l.id}</td>
                  <td className="max-w-48 truncate px-3 py-2">{l.clientName || "Unnamed"}</td>
                  <td className="px-3 py-2">
                    <StatusBadge lead={l} />
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    {l.closer.name} → {l.writer?.name ?? "—"}
                  </td>
                  <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">
                    {l.monthlyPremiumCents != null ? money(l.monthlyPremiumCents) : "—"}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{dateTime(l.submittedAt)}</td>
                </tr>
              ))}
              {d && d.latest.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">
                    No applications yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
      {open ? <LeadDrawer slug={slug} id={open} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}
