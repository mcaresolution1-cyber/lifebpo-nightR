"use client";

import { type CrmRoleName, type LeadSummaryDTO, money } from "@teamhub/core/crm-types";
import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheckIcon,
  BellIcon,
  ClipboardListIcon,
  FileTextIcon,
  FileSearchIcon,
  PhoneCallIcon,
  PlusIcon,
  UserCheckIcon,
  UsersIcon,
} from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { LiveDot } from "@/components/ui/live-dot";
import { StatCard } from "@/components/ui/stat-card";
import type { Tone } from "@/components/ui/status-pill";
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
  const cards: { label: string; value: number | undefined; icon: typeof UsersIcon; tone: Tone }[] = [
    { label: "All leads", value: d?.cards.all, icon: ClipboardListIcon, tone: "primary" },
    { label: "Ready to review", value: d?.cards.ready, icon: FileSearchIcon, tone: "warning" },
    { label: "Verified", value: d?.cards.verified, icon: BadgeCheckIcon, tone: "info" },
    { label: "Follow-ups", value: d?.cards.followUps, icon: PhoneCallIcon, tone: "highlight" },
  ];
  return (
    <Page size="wide">
      <PageHeader title="Overview" description="Live view of the applications you can see.">
        {role !== "WRITER" ? (
          <Button asChild>
            <Link href={`/w/${slug}/crm/new`}>
              <PlusIcon /> New application
            </Link>
          </Button>
        ) : null}
      </PageHeader>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((c) => (
          <StatCard key={c.label} label={c.label} value={c.value ?? 0} icon={c.icon} tone={c.tone} />
        ))}
      </div>
      <div
        className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border bg-rail px-4 py-3 text-sm text-rail-foreground shadow-card"
        aria-live="polite"
      >
        <span className="inline-flex items-center gap-2 font-semibold text-[oklch(0.8_0.15_150)]">
          <LiveDot />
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
      <section className="grid gap-3">
        <h2 className="text-base font-semibold">Latest applications</h2>
        <div className="max-h-[70vh] overflow-auto rounded-xl border bg-card shadow-card">
          <table className="data-table zebra w-full text-sm">
            <thead>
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
                <tr key={l.id} className="cursor-pointer border-t" onClick={() => setOpen(l.id)}>
                  <td className="px-3 py-2 font-mono text-xs">
                    <span className="inline-flex items-center gap-2">
                      <FileTextIcon className="size-4 text-muted-foreground" aria-hidden />
                      {l.id}
                    </span>
                  </td>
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
                  <td colSpan={6} className="p-4">
                    <EmptyState
                      icon={FileTextIcon}
                      title="No applications yet"
                      description="Applications you create or are assigned appear here as soon as they are saved."
                      action={
                        role !== "WRITER" ? (
                          <Button asChild>
                            <Link href={`/w/${slug}/crm/new`}>
                              <PlusIcon /> New application
                            </Link>
                          </Button>
                        ) : null
                      }
                    />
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
