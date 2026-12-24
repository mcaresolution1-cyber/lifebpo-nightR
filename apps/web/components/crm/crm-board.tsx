"use client";

import type { CrmBoardDTO } from "@teamhub/core";
import { money } from "@teamhub/core/crm-types";
import { useQuery } from "@tanstack/react-query";
import { BadgeDollarSignIcon, FileTextIcon, HandshakeIcon, PenLineIcon, TrophyIcon, UsersIcon } from "lucide-react";
import { LayoutGroup } from "motion/react";
import { useState } from "react";
import { Empty, Segmented } from "@/components/ops/common";
import { Podium, useCelebrations } from "@/components/ops/podium";
import { LiveDot } from "@/components/ui/live-dot";
import { StatCard } from "@/components/ui/stat-card";
import { UserAvatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi } from "./crm-api";
import { StatusBadge } from "./lead-ui";

type Period = "today" | "week" | "month" | "custom";
const MEDAL = ["bg-gold text-[oklch(0.3_0.06_80)]", "bg-silver text-slate-900", "bg-bronze text-white"];

/** Sales leaderboard: closers ranked by deals closed (then premium); writing agents alongside. No client data. */
export function CrmBoard({ slug, myId }: { slug: string; myId: string }) {
  const [period, setPeriod] = useState<Period>("today");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [teamId, setTeamId] = useState("");
  const [tab, setTab] = useState<"closers" | "writers">("closers");
  const ready = period !== "custom" || (from && to);
  const qs = new URLSearchParams({ period, teamId, ...(period === "custom" ? { from, to } : {}) }).toString();
  const q = useQuery({
    queryKey: keys.crm(slug, "board", qs),
    queryFn: () => crmApi<CrmBoardDTO>(`/api/w/${slug}/crm/board?${qs}`),
    enabled: !!ready,
    refetchInterval: 60_000,
  });
  const d = q.data;
  const maxClosed = Math.max(1, ...(d?.closers.map((r) => r.closed) ?? [0]));
  const podium =
    tab === "closers"
      ? (d?.closers ?? [])
          .filter((r) => r.closed > 0)
          .slice(0, 3)
          .map((r) => ({
            id: r.userId,
            name: r.name,
            image: r.image,
            rank: r.rank,
            value: r.closed,
            caption: `${r.closed === 1 ? "deal" : "deals"} · ${money(r.premiumCents)}/mo${r.conversion != null ? ` · ${r.conversion}% conversion` : ""}`,
          }))
      : (d?.writers ?? [])
          .filter((r) => r.closed > 0 || r.handled > 0)
          .slice(0, 3)
          .map((r) => ({
            id: r.userId,
            name: r.name,
            image: r.image,
            rank: r.rank,
            value: r.closed,
            caption: `closed · ${r.handled} handled`,
          }));
  const celebrate = useCelebrations(`${qs}:${tab}`, d ? podium.map((p) => p.id) : undefined);

  return (
    <Page size="wide">
      <PageHeader
        title="Sales leaderboard"
        description={
          d
            ? `${d.from === d.to ? d.from : `${d.from} to ${d.to}`} · business days in ${d.timeZone}`
            : "Deals closed by each closer."
        }
      >
        <span className="inline-flex h-7 items-center gap-2 rounded-full bg-success/14 px-3 text-xs font-semibold text-success">
          <LiveDot /> Live
        </span>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Period"
          value={period}
          onChange={setPeriod}
          options={[
            { value: "today", label: "Today" },
            { value: "week", label: "Week" },
            { value: "month", label: "Month" },
            { value: "custom", label: "Custom" },
          ]}
        />
        {period === "custom" ? (
          <>
            <Input aria-label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-auto" />
            <Input aria-label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-auto" />
          </>
        ) : null}
        <NativeSelect aria-label="Team or campaign" value={teamId} onChange={(e) => setTeamId(e.target.value)} className="w-auto">
          <option value="">All teams and campaigns</option>
          {d?.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.kind === "CAMPAIGN" ? "campaign" : t.kind.toLowerCase()})
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Deals closed" icon={HandshakeIcon} tone="success" value={d?.totals.closed ?? 0} />
        <StatCard
          label="Monthly premium closed"
          icon={BadgeDollarSignIcon}
          tone="highlight"
          value={d?.totals.premiumCents ?? 0}
          format={(n) => money(Math.round(n))}
        />
        <StatCard label="Applications submitted" icon={FileTextIcon} tone="info" value={d?.totals.submitted ?? 0} />
      </div>

      <Segmented
        label="Leaderboard"
        value={tab}
        onChange={setTab}
        options={[
          { value: "closers", label: "Closers", icon: UsersIcon },
          { value: "writers", label: "Writing agents", icon: PenLineIcon },
        ]}
      />

      <LayoutGroup id={`crm-board-${tab}`}>
        {d ? (
          podium.length ? (
            <Podium label="Podium" entries={podium} celebrate={celebrate} />
          ) : (
            <Empty icon={TrophyIcon} description="The podium fills up as deals are closed in this period.">
              No deals closed yet
            </Empty>
          )
        ) : null}
      </LayoutGroup>

      <div className="max-h-[70vh] overflow-auto rounded-xl border bg-card shadow-card">
        {tab === "closers" ? (
          <table className="data-table zebra w-full text-sm">
            <thead>
              <tr>
                <th className="w-12 px-3 py-2 text-start font-medium">#</th>
                <th className="px-3 py-2 text-start font-medium">Closer</th>
                <th className="px-3 py-2 text-start font-medium">Sales (deals closed)</th>
                <th className="hidden px-3 py-2 text-end font-medium sm:table-cell">Premium / mo</th>
                <th className="hidden px-3 py-2 text-end font-medium md:table-cell">Submitted</th>
                <th className="hidden px-3 py-2 text-end font-medium md:table-cell">Verified</th>
                <th className="px-3 py-2 text-end font-medium">Conversion</th>
              </tr>
            </thead>
            <tbody>
              {d?.closers.map((r) => (
                <tr key={r.userId} className={cn("border-t", r.userId === myId && "!bg-primary/10")}>
                  <td className="px-3 py-2">
                    <Rank rank={r.rank} has={r.closed > 0} />
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <UserAvatar name={r.name} image={r.image} className="size-7" />
                      <span className="truncate">{r.name}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <span className="w-6 text-end font-semibold tabular-nums">{r.closed || "–"}</span>
                      <span className="h-2 w-full max-w-40 rounded-full bg-muted">
                        <span
                          className="block h-2 rounded-full bg-success transition-[width] duration-500 motion-reduce:transition-none"
                          style={{ width: `${(r.closed / maxClosed) * 100}%` }}
                        />
                      </span>
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 text-end tabular-nums sm:table-cell">
                    {r.premiumCents ? money(r.premiumCents) : "–"}
                  </td>
                  <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">{r.submitted || "–"}</td>
                  <td className="hidden px-3 py-2 text-end tabular-nums md:table-cell">{r.verified || "–"}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{r.conversion != null ? `${r.conversion}%` : "–"}</td>
                </tr>
              ))}
              {d && !d.closers.length ? <EmptyRow cols={7} /> : null}
            </tbody>
          </table>
        ) : (
          <table className="data-table zebra w-full text-sm">
            <thead>
              <tr>
                <th className="w-12 px-3 py-2 text-start font-medium">#</th>
                <th className="px-3 py-2 text-start font-medium">Writing agent</th>
                <th className="px-3 py-2 text-end font-medium">Closed</th>
                <th className="px-3 py-2 text-end font-medium">Handled</th>
                <th className="hidden px-3 py-2 text-end font-medium sm:table-cell">Avg. time to outcome</th>
                <th className="hidden px-3 py-2 text-end font-medium sm:table-cell">Returns</th>
              </tr>
            </thead>
            <tbody>
              {d?.writers.map((r) => (
                <tr key={r.userId} className={cn("border-t", r.userId === myId && "!bg-primary/10")}>
                  <td className="px-3 py-2">
                    <Rank rank={r.rank} has={r.closed > 0 || r.handled > 0} />
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <UserAvatar name={r.name} image={r.image} className="size-7" />
                      {r.name}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-end font-semibold tabular-nums">{r.closed || "–"}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{r.handled || "–"}</td>
                  <td className="hidden px-3 py-2 text-end tabular-nums sm:table-cell">
                    {r.avgMinutes != null ? duration(r.avgMinutes) : "–"}
                  </td>
                  <td className="hidden px-3 py-2 text-end tabular-nums sm:table-cell">{r.returns || "–"}</td>
                </tr>
              ))}
              {d && !d.writers.length ? <EmptyRow cols={6} /> : null}
            </tbody>
          </table>
        )}
      </div>
      {d?.submissions ? <Submissions rows={d.submissions} timeZone={d.timeZone} /> : null}
      <p className="text-xs text-muted-foreground">
        Each deal counts once, on the business day of its first Deal Closed, for the closer who wrote the application. Reopened
        deals lose their credit.
      </p>
    </Page>
  );
}

function duration(min: number) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h ${min % 60} min` : `${Math.round(h / 24)} days`;
}

function Rank({ rank, has }: { rank: number; has: boolean }) {
  if (!has) return <span className="text-muted-foreground">–</span>;
  if (rank <= 3)
    return (
      <span className={cn("inline-flex size-6 items-center justify-center rounded-full text-xs font-bold", MEDAL[rank - 1])}>
        {rank === 1 ? <TrophyIcon className="size-3.5" /> : rank}
      </span>
    );
  return <span className="tabular-nums">{rank}</span>;
}

function EmptyRow({ cols }: { cols: number }) {
  return (
    <tr>
      <td colSpan={cols} className="p-4">
        <Empty icon={UsersIcon}>Nobody on this leaderboard yet.</Empty>
      </td>
    </tr>
  );
}

/** Applications submitted in the period: who submitted each one, when, to whom, and its status. No client details. */
function Submissions({ rows, timeZone }: { rows: NonNullable<CrmBoardDTO["submissions"]>; timeZone: string }) {
  const when = new Intl.DateTimeFormat(undefined, {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <section className="grid gap-2" aria-labelledby="submissions-title" data-testid="crm-submissions">
      <h2 id="submissions-title" className="flex items-center gap-2 text-base font-semibold">
        <FileTextIcon className="size-4 text-muted-foreground" aria-hidden /> Submitted applications
        <span className="text-sm font-normal text-muted-foreground">({rows.length})</span>
      </h2>
      <div className="overflow-x-auto rounded-lg border bg-white dark:bg-card">
        <table className="data-table zebra w-full text-sm">
          <thead>
            <tr>
              <th className="px-3 py-2 text-start font-medium">Lead</th>
              <th className="px-3 py-2 text-start font-medium">Closer</th>
              <th className="hidden px-3 py-2 text-start font-medium md:table-cell">Writing agent</th>
              <th className="px-3 py-2 text-start font-medium">Submitted</th>
              <th className="px-3 py-2 text-start font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="px-3 py-2">
                  <span className="block font-medium">{r.clientName || "–"}</span>
                  <span className="font-mono text-xs text-muted-foreground">{r.id}</span>
                </td>
                <td className="px-3 py-2">{r.closer}</td>
                <td className="hidden px-3 py-2 md:table-cell">
                  {r.writer ?? (r.agency ? "Queue" : "–")}
                  {r.agency ? <span className="text-xs text-muted-foreground"> ({r.agency})</span> : null}
                </td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">{when.format(new Date(r.submittedAt))}</td>
                <td className="px-3 py-2">
                  <StatusBadge lead={{ status: r.status, returned: false }} />
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr>
                <td colSpan={5} className="p-4">
                  <Empty icon={FileTextIcon}>No applications submitted in this period.</Empty>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
