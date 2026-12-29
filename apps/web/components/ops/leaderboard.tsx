"use client";

import type { BoardTeamDTO, LeaderboardDTO, ScoreSheetDTO } from "@teamhub/core";
import type { TargetMetric, TargetPeriod } from "@teamhub/db";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  AwardIcon,
  BadgeDollarSignIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MinusIcon,
  PencilLineIcon,
  PhoneForwardedIcon,
  SigmaIcon,
  SparklesIcon,
  StarIcon,
  TargetIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  TrophyIcon,
  UsersIcon,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LiveDot } from "@/components/ui/live-dot";
import { StatCard } from "@/components/ui/stat-card";
import { StatusPill } from "@/components/ui/status-pill";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/ui/page";
import { Segmented, useZonedFormat } from "./common";
import { Podium, SPRING, useCelebrations } from "./podium";
import { NightrrLoader } from "@/components/brand";

const METRIC_LABEL: Record<TargetMetric, string> = { SALES: msg("Sales"), TRANSFERS: msg("Transfers") };
const METRIC_ICON = { SALES: BadgeDollarSignIcon, TRANSFERS: PhoneForwardedIcon } as const;
const PERIOD_LABEL: Record<TargetPeriod, string> = { DAY: msg("Today"), WEEK: msg("Week"), MONTH: msg("Month") };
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

type Row = LeaderboardDTO["rows"][number];

/** Stars: against the per-person goal when one is set (100% / 150% / 200%), otherwise at 5 / 10 / 25. */
export function starsFor(value: number, perPerson: number | null | undefined) {
  const steps = perPerson ? [perPerson, perPerson * 1.5, perPerson * 2] : [5, 10, 25];
  return steps.filter((s) => value >= s).length;
}

/** Previous-period rank with the board's own rule (ties share a rank); null when there was nothing then. */
function previousRanks(rows: Row[]) {
  const values = rows.map((r) => r.previous).sort((a, b) => b - a);
  return new Map(rows.map((r) => [r.userId, r.previous > 0 ? values.indexOf(r.previous) + 1 : null]));
}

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
    placeholderData: (prev) => prev,
  });
  const f = useZonedFormat("UTC");
  const data = board.data;
  const per = data?.target?.perPerson;
  const celebrate = useCelebrations(
    qs,
    data?.rows.filter((r) => r.value > 0 && r.rank <= 3).map((r) => r.userId),
    data ? new Map(data.rows.map((r) => [r.userId, starsFor(r.value, per)])) : undefined,
  );

  if (!teams.length)
    return (
      <Page>
        <PageHeader title={t("Leaderboard")} />
        <EmptyState
          icon={TrophyIcon}
          title={t("You are not in a team yet")}
          description={t("Leaderboards appear for the teams and campaigns you belong to. Ask your manager to add you to one.")}
        />
      </Page>
    );

  const periodLabel = data
    ? data.period === "DAY"
      ? f.day(data.from)
      : `${f.day(data.from)} – ${f.day(addDays(data.to, -1))}`
    : "";

  return (
    <Page size="wide">
      <PageHeader title={t("Leaderboard")} description={t("Results entered by team leads, ranked for the period you choose.")}>
        {back === 0 ? (
          <span className="inline-flex h-7 items-center gap-2 rounded-full bg-success/14 px-3 text-xs font-semibold text-success">
            <LiveDot /> {t("Live")}
          </span>
        ) : null}
      </PageHeader>

      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        {teams.length > 1 ? (
          <div className="-mx-1 max-w-full overflow-x-auto px-1 [scrollbar-width:none]">
            <Segmented
              label={t("Team")}
              value={teamId}
              onChange={setTeamId}
              options={teams.map((team) => ({ value: team.id, label: team.name, icon: UsersIcon }))}
            />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label={t("Measure")}
            value={metric}
            onChange={setMetric}
            options={(Object.keys(METRIC_LABEL) as TargetMetric[]).map((m) => ({
              value: m,
              label: t(METRIC_LABEL[m]),
              icon: METRIC_ICON[m],
            }))}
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
        </div>
        <div className="flex items-center gap-1 lg:ms-auto">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("Earlier period")}
            onClick={() => setBack((b) => Math.min(24, b + 1))}
          >
            <ChevronLeftIcon className="rtl:rotate-180" />
          </Button>
          <span className="min-w-36 text-center text-sm font-semibold tabular-nums" aria-live="polite">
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
          <LayoutGroup id={`board-${qs}`}>
            <BoardPodium data={data} celebrate={celebrate} />
            <Ranking data={data} />
          </LayoutGroup>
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
        <NightrrLoader label={t("Loading")} className="py-16" />
      )}
    </Page>
  );
}

function Summary({ data }: { data: LeaderboardDTO }) {
  const t = useT();
  const goal = data.target;
  const pct = goal ? Math.min(100, Math.round((data.total / goal.value) * 100)) : 0;
  const per = goal?.perPerson ?? null;
  const metGoal = per ? data.rows.filter((r) => r.value >= per).length : data.rows.filter((r) => r.value > 0).length;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <StatCard
        label={t("Team total")}
        icon={SigmaIcon}
        value={data.total}
        change={data.total === 0 && data.previousTotal === 0 ? null : data.total - data.previousTotal}
        changeLabel={t(compareLabel(data))}
      />
      <StatCard
        label={t("Team target")}
        icon={TargetIcon}
        tone="highlight"
        value={goal ? pct : 0}
        suffix={goal ? "%" : undefined}
      >
        {goal ? (
          <>
            <div
              role="progressbar"
              aria-label={t("Progress toward the team target")}
              aria-valuemin={0}
              aria-valuemax={goal.value}
              aria-valuenow={Math.min(data.total, goal.value)}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {t("{total} of {goal}", { total: data.total, goal: goal.value })}
              {goal.perPerson ? ` · ${t("Goal per person: {n}", { n: goal.perPerson })}` : ""}
            </p>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t("No target set for this period.")}</p>
        )}
      </StatCard>
      <StatCard
        label={per ? t("Goal met") : t("With results")}
        icon={AwardIcon}
        tone="success"
        value={metGoal}
        suffix={` ${t("of {n}", { n: data.rows.length })}`}
      >
        <p className="text-xs text-muted-foreground">
          {per ? t("People who reached their own goal.") : t("People with a result this period.")}
        </p>
      </StatCard>
    </div>
  );
}

function Stars({ n, className }: { n: number; className?: string }) {
  const t = useT();
  if (!n) return null;
  return (
    <span className={cn("inline-flex items-center gap-px", className)} title={t("{n} stars", { n })}>
      {[0, 1, 2].map((i) => (
        <StarIcon key={i} aria-hidden className={cn("size-3.5", i < n ? "fill-gold text-gold" : "text-border")} />
      ))}
      <span className="sr-only">{t("{n} stars", { n })}</span>
    </span>
  );
}

function Movement({ rank, before, value }: { rank: number; before: number | null; value: number }) {
  const t = useT();
  if (value === 0) return <span className="inline-block w-8" aria-hidden />;
  if (before === null)
    return (
      <span className="inline-flex w-8 items-center text-xs font-bold text-highlight" title={t("New this period")}>
        <SparklesIcon className="size-3.5" aria-hidden />
        <span className="sr-only">{t("New this period")}</span>
      </span>
    );
  const d = before - rank;
  if (d === 0)
    return (
      <span className="inline-flex w-8 items-center text-muted-foreground" title={t("Same place")}>
        <MinusIcon className="size-3.5" aria-hidden />
        <span className="sr-only">{t("Same place")}</span>
      </span>
    );
  const up = d > 0;
  const Icon = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn("inline-flex w-8 items-center gap-0.5 text-xs font-bold tabular-nums", up ? "text-success" : "text-danger")}
      title={up ? t("Up {n} places", { n: d }) : t("Down {n} places", { n: -d })}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{up ? t("Up {n} places", { n: d }) : t("Down {n} places", { n: -d })}</span>
      <span aria-hidden>{Math.abs(d)}</span>
    </span>
  );
}

function Change({ now, before, className }: { now: number; before: number; className?: string }) {
  const t = useT();
  const diff = now - before;
  if (now === 0 && before === 0) return <span className={cn("text-muted-foreground", className)}>–</span>;
  if (diff === 0) return <span className={cn("text-muted-foreground", className)}>±0</span>;
  const Icon = diff > 0 ? TrendingUpIcon : TrendingDownIcon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 font-semibold tabular-nums",
        diff > 0 ? "text-success" : "text-danger",
        className,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{diff > 0 ? t("Up") : t("Down")}</span>
      {diff > 0 ? "+" : "−"}
      {Math.abs(diff)}
    </span>
  );
}

function BoardPodium({ data, celebrate }: { data: LeaderboardDTO; celebrate: { ids: Set<string>; at: number } }) {
  const t = useT();
  const before = previousRanks(data.rows);
  const top = data.rows.filter((r) => r.value > 0).slice(0, 3);
  const measure = t(METRIC_LABEL[data.metric]).toLowerCase();
  if (!data.rows.length) return null;
  if (!top.length)
    return (
      <EmptyState
        icon={TrophyIcon}
        title={t("No results yet for this period")}
        description={
          data.team.canSetTargets
            ? t("Enter today's results below and the podium fills up straight away.")
            : t("The podium fills up as your team lead enters results.")
        }
        action={
          data.team.canSetTargets ? (
            <Button
              variant="outline"
              onClick={() => document.getElementById("results-title")?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              <PencilLineIcon /> {t("Enter results")}
            </Button>
          ) : null
        }
      />
    );
  return (
    <Podium
      label={t("Podium")}
      celebrate={celebrate}
      entries={top.map((r) => ({
        id: r.userId,
        name: r.name,
        image: r.image,
        rank: r.rank,
        value: r.value,
        badges: (
          <>
            <Stars n={starsFor(r.value, data.target?.perPerson)} />
            <Movement rank={r.rank} before={before.get(r.userId) ?? null} value={r.value} />
          </>
        ),
        caption: (
          <>
            {measure} · <Change now={r.value} before={r.previous} /> {t(compareLabel(data))}
          </>
        ),
      }))}
    />
  );
}

function Sparkline({ values, up }: { values: number[]; up: boolean | null }) {
  if (values.length < 2) return <span className="inline-block h-6 w-[72px]" aria-hidden />;
  const w = 72;
  const h = 24;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - (v / max) * (h - 6)] as const);
  const color = up === null ? "var(--muted-foreground)" : up ? "var(--success)" : "var(--danger)";
  const last = pts[pts.length - 1]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="overflow-visible">
      <polyline
        points={pts.map(([x, y]) => `${x},${y}`).join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r={2.5} fill={color} />
    </svg>
  );
}

function Ranking({ data }: { data: LeaderboardDTO }) {
  const t = useT();
  const before = previousRanks(data.rows);
  const per = data.target?.perPerson ?? null;
  // The podium holds the first three with results; everyone else is listed here in board order.
  const onPodium = new Set(
    data.rows
      .filter((r) => r.value > 0)
      .slice(0, 3)
      .map((r) => r.userId),
  );
  const rest = data.rows.filter((r) => !onPodium.has(r.userId));
  return (
    <section aria-labelledby="lb-ranking" className="overflow-hidden rounded-xl border bg-card shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-6">
        <h3 id="lb-ranking" className="text-base font-semibold">
          {t("Ranking")}
        </h3>
        <span className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <StarIcon className="size-3.5" aria-hidden />
            {per ? t("Stars at 100%, 150% and 200% of the goal") : t("Stars at 5, 10 and 25")}
          </span>
          <span>
            {t(METRIC_LABEL[data.metric])} · {data.team.name}
          </span>
        </span>
      </div>
      {data.rows.length === 0 ? (
        <div className="p-4 sm:p-6">
          <EmptyState
            compact
            icon={UsersIcon}
            title={t("Nobody in this team yet.")}
            description={t("People appear here once they are added to the team.")}
          />
        </div>
      ) : rest.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground sm:px-6">{t("Everyone is on the podium.")}</p>
      ) : (
        <ol className="divide-y">
          <AnimatePresence initial={false}>
            {rest.map((r, i) => {
              const goal = per !== null && r.value >= per;
              return (
                <motion.li
                  layout
                  layoutId={r.userId}
                  key={r.userId}
                  transition={SPRING}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className={cn(
                    "grid grid-cols-[2rem_2rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 transition-colors hover:bg-primary/7 sm:grid-cols-[2rem_2rem_minmax(0,1fr)_72px_3.5rem_4rem] sm:px-6",
                    i % 2 === 1 && "bg-muted/45",
                  )}
                >
                  <span className="text-sm font-bold text-muted-foreground tabular-nums">
                    <span className="sr-only">{t("Rank")} </span>
                    {r.value > 0 ? r.rank : "–"}
                  </span>
                  <Movement rank={r.rank} before={before.get(r.userId) ?? null} value={r.value} />
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar name={r.name} image={r.image} className="size-8 rounded-full" />
                    <div className="grid min-w-0 gap-0.5">
                      <span className="truncate font-medium">{r.name}</span>
                      {goal || starsFor(r.value, per) ? (
                        <span className="flex items-center gap-2">
                          {goal ? (
                            <StatusPill tone="success" icon={TargetIcon} className="h-5 text-[11px]">
                              {t("Goal met")}
                            </StatusPill>
                          ) : null}
                          <Stars n={starsFor(r.value, per)} />
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <span className="hidden sm:block">
                    <Sparkline values={r.trend} up={r.value === 0 && r.previous === 0 ? null : r.value >= r.previous} />
                  </span>
                  <AnimatedNumber value={r.value} className="text-end text-lg font-bold" />
                  <span className="hidden text-end text-xs sm:block">
                    <Change now={r.value} before={r.previous} />
                  </span>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </section>
  );
}

function Panel({ className, ...props }: React.ComponentProps<"section">) {
  return <section className={cn("rounded-xl border bg-card p-4 shadow-card sm:p-6", className)} {...props} />;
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
          <h3 id="results-title" className="scroll-mt-4 text-base font-semibold">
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
          <h3 id="target-title" className="text-base font-semibold">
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
