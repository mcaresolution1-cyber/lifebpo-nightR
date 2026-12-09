"use client";

import type { CrmBoardDTO } from "@teamhub/core";
import { money } from "@teamhub/core/crm-types";
import { useQuery } from "@tanstack/react-query";
import { TrophyIcon } from "lucide-react";
import { useState } from "react";
import { Segmented } from "@/components/ops/common";
import { UserAvatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi } from "./crm-api";

type Period = "today" | "week" | "month" | "custom";
const MEDAL = ["bg-amber-400 text-amber-950", "bg-slate-300 text-slate-900", "bg-orange-300 text-orange-950"];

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
  const top = d?.closers[0];
  const maxClosed = Math.max(1, ...(d?.closers.map((r) => r.closed) ?? [0]));

  return (
    <Page size="wide">
      <PageHeader
        title="Sales leaderboard"
        description={
          d
            ? `${d.from === d.to ? d.from : `${d.from} to ${d.to}`} · business days in ${d.timeZone}`
            : "Deals closed by each closer."
        }
      />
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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Deals closed" value={d?.totals.closed} />
        <Stat label="Monthly premium closed" value={d ? money(d.totals.premiumCents) : undefined} />
        <Stat label="Applications submitted" value={d?.totals.submitted} />
        <Stat label="Top closer" value={top && top.closed ? top.name : "—"} />
      </div>

      <Segmented
        label="Leaderboard"
        value={tab}
        onChange={setTab}
        options={[
          { value: "closers", label: "Closers" },
          { value: "writers", label: "Writing agents" },
        ]}
      />

      <div className="overflow-x-auto rounded-lg border">
        {tab === "closers" ? (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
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
                <tr key={r.userId} className={cn("border-t", r.userId === myId && "bg-emerald-50/70 dark:bg-emerald-950/30")}>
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
                          className="block h-2 rounded-full bg-emerald-600"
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
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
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
                <tr key={r.userId} className={cn("border-t", r.userId === myId && "bg-emerald-50/70 dark:bg-emerald-950/30")}>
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

function Stat({ label, value }: { label: string; value: string | number | undefined }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-xl font-semibold tabular-nums">{value ?? "—"}</p>
    </div>
  );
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
      <td colSpan={cols} className="px-3 py-10 text-center text-muted-foreground">
        Nobody on this leaderboard yet.
      </td>
    </tr>
  );
}
