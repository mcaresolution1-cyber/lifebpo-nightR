"use client";

import type { BoardTeamDTO, LeaderboardDTO, ScoreSheetDTO } from "@teamhub/core";
import type { TargetMetric, TargetPeriod } from "@teamhub/db";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, ChevronLeftIcon, ChevronRightIcon, TrophyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/ui/page";
import { Empty, Segmented, useZonedFormat } from "./common";

const METRIC_LABEL: Record<TargetMetric, string> = { SALES: msg("Sales"), TRANSFERS: msg("Transfers") };
const PERIOD_LABEL: Record<TargetPeriod, string> = { DAY: msg("Day"), WEEK: msg("Week"), MONTH: msg("Month") };
const PREVIOUS_LABEL: Record<TargetPeriod, string> = {
  DAY: msg("vs previous day"),
  WEEK: msg("vs previous week"),
  MONTH: msg("vs previous month"),
};
/** While a week or month is running, it is compared with the same days of the one before. */
const SO_FAR_LABEL: Record<TargetPeriod, string> = {
  DAY: msg("vs previous day"),
  WEEK: msg("vs the same days last week"),
  MONTH: msg("vs the same days last month"),
};
const compareLabel = (d: LeaderboardDTO) => (d.partial ? SO_FAR_LABEL : PREVIOUS_LABEL)[d.period];

export function LeaderboardPage({ slug, teams }: { slug: string; teams: BoardTeamDTO[] }) {
  const t = useT();
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [metric, setMetric] = useState<TargetMetric>("SALES");
  const [period, setPeriod] = useState<TargetPeriod>("DAY");
  const [back, setBack] = useState(0);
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
      <Page>
        <PageHeader title={t("Leaderboard")} />
        <Empty>{t("You are not in a team yet. Leaderboards appear for the teams and campaigns you belong to.")}</Empty>
      </Page>
    );

  const periodLabel = data
    ? data.period === "DAY"
      ? f.day(data.from)
      : `${f.day(data.from)} – ${f.day(addDays(data.to, -1))}`
    : "";

  return (
    <Page>
      <PageHeader title={t("Leaderboard")} description={t("Results entered by team leads, ranked for the period you choose.")} />

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        {teams.length > 1 ? (
          <div className="sm:w-56">
            <Label htmlFor="lb-team" className="sr-only">
              {t("Team")}
            </Label>
            <NativeSelect id="lb-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        <Segmented
          label={t("Measure")}
          value={metric}
          onChange={setMetric}
          options={(Object.keys(METRIC_LABEL) as TargetMetric[]).map((m) => ({ value: m, label: t(METRIC_LABEL[m]) }))}
        />
        <Segmented
          label={t("Period")}
          value={period}
          onChange={(p) => {
            setPeriod(p);
            setBack(0);
          }}
          options={(Object.keys(PERIOD_LABEL) as TargetPeriod[]).map((p) => ({ value: p, label: t(PERIOD_LABEL[p]) }))}
        />
        <div className="flex items-center gap-1 sm:ms-auto">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("Earlier period")}
            onClick={() => setBack((b) => Math.min(24, b + 1))}
          >
            <ChevronLeftIcon className="rtl:rotate-180" />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium tabular-nums" aria-live="polite">
            {periodLabel}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("Later period")}
            onClick={() => setBack((b) => Math.max(0, b - 1))}
            disabled={back === 0}
          >
            <ChevronRightIcon className="rtl:rotate-180" />
          </Button>
        </div>
      </div>

      {data ? (
        <>
          <Summary data={data} />
          <Ranking data={data} />
          {data.team.canSetTargets ? (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
              <ResultsForm key={`${data.team.id}:${data.metric}`} slug={slug} teamId={data.team.id} metric={data.metric} />
              <TargetForm
                key={`${data.team.id}:${data.metric}:${data.period}:${data.target?.value}:${data.target?.perPerson}`}
                slug={slug}
                data={data}
              />
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      )}
    </Page>
  );
}

function Panel({ className, ...props }: React.ComponentProps<"section">) {
  return <section className={cn("rounded-lg border bg-card p-4 sm:p-5", className)} {...props} />;
}

function Change({ now, before, className }: { now: number; before: number; className?: string }) {
  const t = useT();
  const diff = now - before;
  if (now === 0 && before === 0) return <span className={cn("text-muted-foreground", className)}>–</span>;
  if (diff === 0) return <span className={cn("text-muted-foreground", className)}>{t("No change")}</span>;
  const Icon = diff > 0 ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 tabular-nums",
        diff > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{diff > 0 ? t("Up") : t("Down")}</span>
      {Math.abs(diff)}
    </span>
  );
}

function Summary({ data }: { data: LeaderboardDTO }) {
  const t = useT();
  const goal = data.target;
  const pct = goal ? Math.min(100, Math.round((data.total / goal.value) * 100)) : 0;
  const leader = data.rows[0] && data.rows[0].value > 0 ? data.rows[0] : null;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
      <Panel aria-label={t("Team total")} className="grid content-start gap-1">
        <p className="text-sm text-muted-foreground">{t("Team total")}</p>
        <p className="text-3xl font-semibold tabular-nums">{data.total}</p>
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <Change now={data.total} before={data.previousTotal} />
          {t(compareLabel(data))}
        </p>
      </Panel>
      <Panel aria-label={t("Team target")} className="grid content-start gap-1">
        <p className="text-sm text-muted-foreground">{t("Team target")}</p>
        {goal ? (
          <>
            <p className="text-3xl font-semibold tabular-nums">
              {pct}
              <span className="text-lg font-normal text-muted-foreground">%</span>
            </p>
            <div
              role="progressbar"
              aria-label={t("Progress toward the team target")}
              aria-valuemin={0}
              aria-valuemax={goal.value}
              aria-valuenow={Math.min(data.total, goal.value)}
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t("{total} of {goal}", { total: data.total, goal: goal.value })}
              {goal.perPerson ? ` · ${t("Goal per person: {n}", { n: goal.perPerson })}` : ""}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("No target set for this period.")}</p>
        )}
      </Panel>
      <Panel aria-label={t("Top performer")} className="col-span-2 grid content-start gap-1 sm:col-span-1">
        <p className="text-sm text-muted-foreground">{t("Top performer")}</p>
        {leader ? (
          <div className="flex min-w-0 items-center gap-3 pt-1">
            <UserAvatar name={leader.name} image={leader.image} className="size-10 rounded-full" />
            <div className="min-w-0">
              <p className="truncate font-medium">{leader.name}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {leader.value} {t(METRIC_LABEL[data.metric]).toLowerCase()}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("No results yet.")}</p>
        )}
      </Panel>
    </div>
  );
}

const MEDAL = [
  "bg-amber-400/20 text-amber-700 dark:text-amber-300",
  "bg-zinc-400/20 text-zinc-700 dark:text-zinc-300",
  "bg-orange-400/20 text-orange-700 dark:text-orange-300",
];

function Ranking({ data }: { data: LeaderboardDTO }) {
  const t = useT();
  const goal = data.target?.perPerson ?? null;
  const max = Math.max(1, ...data.rows.map((r) => r.value), goal ?? 0);
  return (
    <Panel aria-labelledby="lb-ranking" className="p-0 sm:p-0">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
        <h3 id="lb-ranking" className="font-semibold">
          {t("Ranking")}
        </h3>
        <span className="text-sm text-muted-foreground">
          {t(METRIC_LABEL[data.metric])} · {data.team.name}
        </span>
      </div>
      {data.rows.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground sm:px-5">{t("Nobody in this team yet.")}</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">
            {t("Ranking")}: {t(METRIC_LABEL[data.metric])}
          </caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("Rank")}</th>
              <th scope="col">{t("Name")}</th>
              <th scope="col">{t(METRIC_LABEL[data.metric])}</th>
              <th scope="col">{t(compareLabel(data))}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.map((r) => {
              const met = goal !== null && r.value >= goal;
              const top = r.rank <= 3 && r.value > 0;
              // Nobody is ranked on zero.
              const rank = r.value > 0 ? r.rank : "–";
              return (
                <tr key={r.userId} className="align-middle">
                  <td className="w-12 py-3 ps-4 sm:ps-5">
                    <span
                      className={cn(
                        "flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                        top ? MEDAL[r.rank - 1] : "text-muted-foreground",
                      )}
                    >
                      {r.rank === 1 && r.value > 0 ? <TrophyIcon className="size-3.5" aria-label="1" /> : rank}
                    </span>
                  </td>
                  <td className="py-3 pe-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={r.name} image={r.image} className="size-8 rounded-full" />
                      <div className="grid min-w-0 flex-1 gap-1.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium">{r.name}</span>
                          {met ? (
                            <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400">
                              {t("Goal met")}
                            </span>
                          ) : null}
                        </span>
                        <span className="relative block h-1.5 rounded-full bg-muted" aria-hidden>
                          {r.value > 0 ? (
                            <span
                              className="absolute inset-y-0 start-0 rounded-full bg-primary"
                              style={{ width: `${(r.value / max) * 100}%` }}
                            />
                          ) : null}
                          {goal ? (
                            <span
                              className="absolute -inset-y-0.5 w-px bg-foreground/50"
                              style={{ insetInlineStart: `${(goal / max) * 100}%` }}
                            />
                          ) : null}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="w-14 py-3 pe-3 text-end text-base font-semibold tabular-nums">{r.value}</td>
                  <td className="hidden w-24 py-3 pe-4 text-end text-xs sm:table-cell sm:pe-5">
                    <Change now={r.value} before={r.previous} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function ResultsForm({ slug, teamId, metric }: { slug: string; teamId: string; metric: TargetMetric }) {
  const t = useT();
  const qc = useQueryClient();
  const [day, setDay] = useState("");
  const qs = new URLSearchParams({ teamId, metric, ...(day ? { day } : {}) }).toString();
  const sheet = useQuery({
    queryKey: keys.ops(slug, "targets", "sheet", qs),
    queryFn: () => api<ScoreSheetDTO>(`/api/w/${slug}/leaderboard/scores?${qs}`),
  });
  const [edits, setEdits] = useState<Record<string, string>>({});
  const rows = sheet.data?.rows ?? [];
  const valueOf = (userId: string, saved: number | null) => edits[userId] ?? (saved === null ? "" : String(saved));
  const changed = rows.filter(
    (r) => edits[r.userId] !== undefined && edits[r.userId] !== (r.value === null ? "" : String(r.value)),
  );
  const save = useMutation({
    mutationFn: () =>
      api<ScoreSheetDTO>(`/api/w/${slug}/leaderboard/scores`, {
        method: "PUT",
        body: {
          teamId,
          metric,
          day: sheet.data!.day,
          entries: changed.map((r) => ({ userId: r.userId, value: edits[r.userId] === "" ? null : Number(edits[r.userId]) })),
        },
      }),
    onSuccess: () => {
      toast.success(t("Results saved."));
      setEdits({});
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "targets") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const measure = t(METRIC_LABEL[metric]).toLowerCase();
  return (
    <Panel aria-labelledby="results-title" className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="results-title" className="font-semibold">
            {t("Enter results")}
          </h3>
          <p className="text-sm text-muted-foreground">{t("Each person's {measure} for the day.", { measure })}</p>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="results-day">{t("Day")}</Label>
          <Input
            id="results-day"
            type="date"
            className="w-40"
            value={day || sheet.data?.day || ""}
            max={sheet.data && !day ? sheet.data.day : undefined}
            onChange={(e) => {
              setDay(e.target.value);
              setEdits({});
            }}
          />
        </div>
      </div>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed.length) save.mutate();
        }}
      >
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{sheet.isLoading ? t("Loading…") : t("Nobody in this team yet.")}</p>
        ) : (
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {rows.map((r) => {
              const id = `score-${r.userId}`;
              return (
                <li key={r.userId} className="flex items-center justify-between gap-3">
                  <Label htmlFor={id} className="truncate font-normal">
                    {r.name}
                  </Label>
                  <Input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100000}
                    placeholder="0"
                    className="w-20 text-end tabular-nums"
                    value={valueOf(r.userId, r.value)}
                    onChange={(e) => setEdits((s) => ({ ...s, [r.userId]: e.target.value }))}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-center justify-end gap-3 border-t pt-4">
          {changed.length ? (
            <span className="text-xs text-muted-foreground">{t("{n} unsaved", { n: changed.length })}</span>
          ) : null}
          <Button type="submit" disabled={!changed.length || save.isPending}>
            {t("Save results")}
          </Button>
        </div>
      </form>
    </Panel>
  );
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
    <Panel aria-labelledby="target-title">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-1">
          <h3 id="target-title" className="font-semibold">
            {t("Target")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("Target for {measure} per {period}", {
              measure: t(METRIC_LABEL[data.metric]).toLowerCase(),
              period: t(PERIOD_LABEL[data.period]).toLowerCase(),
            })}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="target-value">{t("Team target")}</Label>
            <Input
              id="target-value"
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="0"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="target-person">{t("Per person")}</Label>
            <Input
              id="target-person"
              type="number"
              inputMode="numeric"
              min={1}
              placeholder={t("Optional")}
              value={perPerson}
              onChange={(e) => setPerPerson(e.target.value)}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("Set the team target to 0 to remove it.")}</p>
        <div className="flex justify-end border-t pt-4">
          <Button type="submit" disabled={save.isPending}>
            {t("Save target")}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
