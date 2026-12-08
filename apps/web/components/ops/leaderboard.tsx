"use client";

import type { BoardTeamDTO, LeaderboardDTO } from "@teamhub/core";
import type { TargetMetric, TargetPeriod } from "@teamhub/db";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, TableIcon, TrophyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { Empty, PageHeader, useZonedFormat } from "./common";

const METRIC_LABEL: Record<TargetMetric, string> = { LEADS_CONVERTED: msg("Conversions"), LEADS_CREATED: msg("Leads created") };
const PERIOD_LABEL: Record<TargetPeriod, string> = { DAY: msg("Day"), WEEK: msg("Week"), MONTH: msg("Month") };

export function LeaderboardPage({ slug, teams }: { slug: string; teams: BoardTeamDTO[] }) {
  const t = useT();
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [metric, setMetric] = useState<TargetMetric>("LEADS_CONVERTED");
  const [period, setPeriod] = useState<TargetPeriod>("DAY");
  const [back, setBack] = useState(0);
  const [asTable, setAsTable] = useState(false);
  const qs = new URLSearchParams({ teamId, metric, period, back: String(back) }).toString();
  const board = useQuery({
    queryKey: keys.ops(slug, "targets", "board", qs),
    queryFn: () => api<LeaderboardDTO>(`/api/w/${slug}/leaderboard?${qs}`),
    enabled: !!teamId,
  });
  const f = useZonedFormat("UTC");
  const data = board.data;
  if (!teams.length)
    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6">
        <PageHeader title={t("Leaderboard")} />
        <Empty>{t("You are not in a team yet. Leaderboards appear for the teams and campaigns you belong to.")}</Empty>
      </div>
    );

  const periodLabel = data
    ? data.period === "DAY"
      ? f.day(data.from)
      : `${f.day(data.from)} – ${f.day(addDays(data.to, -1))}`
    : "";
  const max = Math.max(1, ...(data?.rows.map((r) => r.value) ?? [0]), data?.target?.perPerson ?? 0);
  const goal = data?.target;
  const pct = goal ? Math.min(100, Math.round((data.total / goal.value) * 100)) : 0;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6">
      <PageHeader title={t("Leaderboard")} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="lb-team">{t("Team")}</Label>
          <NativeSelect id="lb-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="lb-metric">{t("Measure")}</Label>
          <NativeSelect id="lb-metric" value={metric} onChange={(e) => setMetric(e.target.value as TargetMetric)}>
            {(Object.keys(METRIC_LABEL) as TargetMetric[]).map((m) => (
              <option key={m} value={m}>
                {t(METRIC_LABEL[m])}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="lb-period">{t("Period")}</Label>
          <NativeSelect
            id="lb-period"
            value={period}
            onChange={(e) => {
              setPeriod(e.target.value as TargetPeriod);
              setBack(0);
            }}
          >
            {(Object.keys(PERIOD_LABEL) as TargetPeriod[]).map((p) => (
              <option key={p} value={p}>
                {t(PERIOD_LABEL[p])}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="outline"
            aria-label={t("Earlier period")}
            onClick={() => setBack((b) => Math.min(24, b + 1))}
          >
            <ChevronLeftIcon className="rtl:rotate-180" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label={t("Later period")}
            onClick={() => setBack((b) => Math.max(0, b - 1))}
            disabled={back === 0}
          >
            <ChevronRightIcon className="rtl:rotate-180" />
          </Button>
          <span className="ms-2 text-sm text-muted-foreground">{periodLabel}</span>
        </div>
      </div>

      {data ? (
        <>
          <section aria-label={t("Team total")} className="grid gap-2 rounded-md border p-4">
            <p className="text-sm text-muted-foreground">
              {t(METRIC_LABEL[data.metric])} · {data.team.name}
            </p>
            <p className="text-3xl font-semibold tabular-nums">
              {data.total}
              {goal ? <span className="text-lg font-normal text-muted-foreground"> / {goal.value}</span> : null}
            </p>
            {goal ? (
              <>
                <div
                  role="progressbar"
                  aria-label={t("Progress toward the team target")}
                  aria-valuemin={0}
                  aria-valuemax={goal.value}
                  aria-valuenow={Math.min(data.total, goal.value)}
                  className="h-2 overflow-hidden rounded-full bg-muted"
                >
                  <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("{pct}% of the team target", { pct })}
                  {goal.perPerson ? ` · ${t("Goal per person: {n}", { n: goal.perPerson })}` : ""}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t("No target set for this period.")}</p>
            )}
          </section>

          <section aria-labelledby="lb-ranking" className="grid gap-2">
            <div className="flex items-center justify-between">
              <h3 id="lb-ranking" className="font-semibold">
                {t("Ranking")}
              </h3>
              <Button size="sm" variant="ghost" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
                <TableIcon /> {asTable ? t("Show bars") : t("Show table")}
              </Button>
            </div>
            {data.rows.length === 0 ? (
              <Empty>{t("Nobody in this team yet.")}</Empty>
            ) : asTable ? (
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">{t("Rank")}</th>
                    <th className="py-1 text-start font-medium">{t("Name")}</th>
                    <th className="py-1 text-end font-medium">{t(METRIC_LABEL[data.metric])}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={r.userId} className="border-t">
                      <td className="py-1.5 tabular-nums">{r.rank}</td>
                      <td className="py-1.5">{r.name}</td>
                      <td className="py-1.5 text-end tabular-nums">{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <ol className="grid gap-1.5">
                {data.rows.map((r) => {
                  const met = goal?.perPerson ? r.value >= goal.perPerson : false;
                  return (
                    <li
                      key={r.userId}
                      tabIndex={0}
                      className="group relative grid grid-cols-[2rem_minmax(7rem,12rem)_1fr_3rem] items-center gap-2 rounded px-1 py-0.5 text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={t("{rank}. {name}: {value}", { rank: r.rank, name: r.name, value: r.value })}
                    >
                      <span className="flex items-center gap-1 tabular-nums text-muted-foreground">
                        {r.rank === 1 && r.value > 0 ? <TrophyIcon className="size-3.5 text-amber-600" aria-hidden /> : null}
                        {r.rank}
                      </span>
                      <span className="truncate">
                        {r.name}
                        {met ? (
                          <span className="ms-1 inline-flex items-center gap-0.5 text-xs text-emerald-700 dark:text-emerald-400">
                            <CheckIcon className="size-3" aria-hidden />
                            {t("Goal met")}
                          </span>
                        ) : null}
                      </span>
                      <span className="relative h-4" aria-hidden>
                        {r.value > 0 ? (
                          <span
                            className="absolute inset-y-0 start-0 rounded-e bg-primary/80"
                            style={{ width: `${(r.value / max) * 100}%` }}
                          />
                        ) : null}
                        {goal?.perPerson ? (
                          <span
                            className="absolute inset-y-[-2px] w-0.5 bg-foreground/40"
                            style={{ insetInlineStart: `${(goal.perPerson / max) * 100}%` }}
                          />
                        ) : null}
                      </span>
                      <span className="text-end tabular-nums">{r.value}</span>
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute -top-8 start-40 z-10 hidden rounded bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow group-hover:block group-focus-visible:block"
                      >
                        {r.name}: {r.value}
                        {goal?.perPerson ? ` · ${t("goal {n}", { n: goal.perPerson })}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          {data.team.canSetTargets ? (
            <TargetForm
              key={`${data.team.id}:${data.metric}:${data.period}:${data.target?.value}:${data.target?.perPerson}`}
              slug={slug}
              data={data}
            />
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      )}
    </div>
  );
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function TargetForm({ slug, data }: { slug: string; data: LeaderboardDTO }) {
  const t = useT();
  const qc = useQueryClient();
  // Remounted (via key) when the team, measure, period or saved target changes.
  const [value, setValue] = useState(data.target ? String(data.target.value) : "");
  const [perPerson, setPerPerson] = useState(data.target?.perPerson ? String(data.target.perPerson) : "");
  const save = useMutation({
    mutationFn: () =>
      api(`/api/w/${slug}/targets`, {
        method: "PUT",
        body: {
          teamId: data.team.id,
          metric: data.metric,
          period: data.period,
          value: Number(value || 0),
          perPerson: perPerson ? Number(perPerson) : null,
        },
      }),
    onSuccess: () => {
      toast.success(t("Target saved."));
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "targets") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md border p-3"
      aria-labelledby="target-title"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p id="target-title" className="w-full text-sm font-medium">
        {t("Target for {measure} per {period}", {
          measure: t(METRIC_LABEL[data.metric]).toLowerCase(),
          period: t(PERIOD_LABEL[data.period]).toLowerCase(),
        })}
      </p>
      <div className="grid gap-1">
        <Label htmlFor="target-value">{t("Team target (0 removes it)")}</Label>
        <Input
          id="target-value"
          type="number"
          min={0}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-36"
        />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="target-person">{t("Per person (optional)")}</Label>
        <Input
          id="target-person"
          type="number"
          min={1}
          value={perPerson}
          onChange={(e) => setPerPerson(e.target.value)}
          className="w-36"
        />
      </div>
      <Button type="submit" disabled={save.isPending}>
        {t("Save target")}
      </Button>
    </form>
  );
}
