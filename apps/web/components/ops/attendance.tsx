"use client";

import type { AttendanceDTO, BoardRowDTO, MyShiftDTO, RosterDTO, ShiftDTO } from "@teamhub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActivityIcon,
  AlarmClockIcon,
  ArchiveIcon,
  CalendarDaysIcon,
  ClockIcon,
  CoffeeIcon,
  DownloadIcon,
  LayoutDashboardIcon,
  LockIcon,
  LockOpenIcon,
  LogInIcon,
  LogOutIcon,
  type LucideIcon,
  MonitorOffIcon,
  MoonIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  TimerIcon,
  UserCheckIcon,
  UserXIcon,
  UsersIcon,
} from "lucide-react";
import { StatCard } from "@/components/ui/stat-card";
import { StatusPill, type Tone } from "@/components/ui/status-pill";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { clockToMinutes, Empty, minutesToClock, type Option, PageHeader, Tabs, useZonedFormat } from "./common";
import { Page } from "@/components/ui/page";
import { useSearchParams } from "next/navigation";
import { MonitoringSettings, MyActivity, TeamActivity } from "./monitoring";
import { NightrrLoader } from "@/components/brand";

const FLAG_LABEL: Record<BoardRowDTO["flags"][number], string> = {
  late: msg("Late"),
  absent: msg("Absent"),
  not_checked_in: msg("Not checked in"),
  locked: msg("Locked out"),
  over_break: msg("Long breaks"),
  left_early: msg("Left early"),
  on_break: msg("On break"),
  not_rostered: msg("Not on the roster"),
  idle: msg("Idle"),
  not_sharing: msg("Screen not shared"),
};

const FLAG_STYLE: Record<BoardRowDTO["flags"][number], { tone: Tone; icon: LucideIcon }> = {
  late: { tone: "warning", icon: AlarmClockIcon },
  absent: { tone: "danger", icon: UserXIcon },
  not_checked_in: { tone: "warning", icon: LogInIcon },
  locked: { tone: "danger", icon: LockIcon },
  over_break: { tone: "danger", icon: TimerIcon },
  left_early: { tone: "warning", icon: LogOutIcon },
  on_break: { tone: "info", icon: CoffeeIcon },
  not_rostered: { tone: "neutral", icon: CalendarDaysIcon },
  idle: { tone: "neutral", icon: MoonIcon },
  not_sharing: { tone: "warning", icon: MonitorOffIcon },
};

type Tab = "me" | "activity" | "today" | "team-activity" | "roster" | "shifts" | "monitoring";
const TABS: Tab[] = ["me", "activity", "today", "team-activity", "roster", "shifts", "monitoring"];

export function AttendancePage({
  slug,
  canManage,
  canEditShifts,
  canManageMonitoring,
  canOverrideLock,
  teams,
}: {
  slug: string;
  canManage: boolean;
  canEditShifts: boolean;
  canManageMonitoring: boolean;
  canOverrideLock: boolean;
  teams: Option[];
}) {
  const t = useT();
  const tabs: { value: Tab; label: string; icon?: LucideIcon }[] = [
    { value: "me", label: t("My shift"), icon: ClockIcon },
    { value: "activity", label: t("My Activity"), icon: ActivityIcon },
    ...(canManage
      ? ([
          { value: "today", label: t("Team board"), icon: LayoutDashboardIcon },
          { value: "team-activity", label: t("Team activity"), icon: UsersIcon },
          { value: "roster", label: t("Roster"), icon: CalendarDaysIcon },
        ] as const)
      : []),
    ...(canEditShifts ? ([{ value: "shifts", label: t("Shifts"), icon: TimerIcon }] as const) : []),
    ...(canEditShifts || canManageMonitoring
      ? ([{ value: "monitoring", label: t("Breaks and monitoring"), icon: SettingsIcon }] as const)
      : []),
  ];
  const asked = useSearchParams().get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(() =>
    asked && TABS.includes(asked) && tabs.some((x) => x.value === asked) ? asked : "me",
  );
  const me = useQuery({
    queryKey: keys.ops(slug, "attendance", "me"),
    queryFn: () => api<MyShiftDTO>(`/api/w/${slug}/attendance/me`),
  });
  return (
    <Page size="wide">
      <PageHeader
        title={t("Attendance")}
        description={t("Check in and out, take breaks, plan shifts and see your own activity.")}
      />
      {tabs.length > 1 ? <Tabs value={tab} onChange={setTab} tabs={tabs} label={t("Attendance sections")} /> : null}
      {tab === "me" ? <MyShift slug={slug} /> : null}
      {tab === "activity" ? <MyActivity slug={slug} /> : null}
      {tab === "today" ? <TeamBoard slug={slug} teams={teams} canOverrideLock={canOverrideLock} /> : null}
      {tab === "team-activity" ? (
        me.data ? (
          <TeamActivity slug={slug} teams={teams} timeZone={me.data.timeZone} />
        ) : (
          <NightrrLoader label={t("Loading")} className="py-16" />
        )
      ) : null}
      {tab === "monitoring" ? <MonitoringSettings slug={slug} canEditBreaks={canEditShifts} /> : null}
      {tab === "roster" ? <Roster slug={slug} teams={teams} /> : null}
      {tab === "shifts" ? <Shifts slug={slug} /> : null}
    </Page>
  );
}

function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

function duration(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function MyShift({ slug }: { slug: string }) {
  const t = useT();
  const qc = useQueryClient();
  const now = useNow();
  const me = useQuery({
    queryKey: keys.ops(slug, "attendance", "me"),
    queryFn: () => api<MyShiftDTO>(`/api/w/${slug}/attendance/me`),
  });
  const history = useQuery({
    queryKey: keys.ops(slug, "attendance", "history"),
    queryFn: () => api<AttendanceDTO[]>(`/api/w/${slug}/attendance/history`),
  });
  const act = useMutation({
    mutationFn: (v: string | { action: string; breakTypeId: string }) =>
      api<MyShiftDTO>(`/api/w/${slug}/attendance/me`, { method: "POST", body: typeof v === "string" ? { action: v } : v }),
    onSuccess: (data) => {
      qc.setQueryData(keys.ops(slug, "attendance", "me"), data);
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance", "history") });
      // Capture starts or stops with the shift and breaks.
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "monitoring") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const f = useZonedFormat(me.data?.timeZone ?? "UTC");
  if (!me.data) return <NightrrLoader label={t("Loading")} className="py-16" />;
  const { shift, attendance: a, breakAllowance, breakTypes } = me.data;
  const checkedIn = !!a && !a.checkOutAt;
  const onBreak = checkedIn && !!a.onBreakSince;
  const breakUsed = a
    ? a.breakMinutes + (a.onBreakSince ? Math.max(0, Math.round((now - Date.parse(a.onBreakSince)) / 60_000)) : 0)
    : 0;

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{t("Today")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-sm">
            {shift
              ? t("Your shift: {name}, {start}–{end}", { name: shift.name, start: f.time(shift.start), end: f.time(shift.end) })
              : t("You are not on the roster today. You can still check in.")}
          </p>
          <div role="status" aria-live="polite" className="grid gap-1">
            {!a ? (
              <p className="text-lg font-semibold">{t("Not checked in")}</p>
            ) : a.checkOutAt ? (
              <p className="text-lg font-semibold">{t("Checked out at {time}", { time: f.time(a.checkOutAt) })}</p>
            ) : onBreak ? (
              <p className="text-lg font-semibold">
                {a.currentBreak?.typeName
                  ? t("{type} since {time}", { type: a.currentBreak.typeName, time: f.time(a.onBreakSince) })
                  : t("On break since {time}", { time: f.time(a.onBreakSince) })}
              </p>
            ) : (
              <p className="text-lg font-semibold">{t("Checked in at {time}", { time: f.time(a.checkInAt) })}</p>
            )}
            {a ? (
              <p className="text-sm text-muted-foreground">
                {checkedIn ? t("On shift for {time}", { time: duration(now - Date.parse(a.checkInAt)) }) : null}
                {a.lateMinutes > 0 ? ` · ${t("{n} minutes late", { n: a.lateMinutes })}` : ""}
              </p>
            ) : null}
            {a ? (
              <p
                className={
                  breakUsed > breakAllowance
                    ? "text-sm font-medium text-red-700 dark:text-red-400"
                    : "text-sm text-muted-foreground"
                }
              >
                {t("Breaks: {used} of {allowed} minutes", { used: breakUsed, allowed: breakAllowance })}
              </p>
            ) : null}
            {onBreak && a.currentBreak ? <BreakTimer current={a.currentBreak} now={now} /> : null}
            {a && a.overLimitBreaks > 0 ? (
              <p className="text-sm font-medium text-red-700 dark:text-red-400">
                {t("{n} breaks went over their limit today.", { n: a.overLimitBreaks })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {!checkedIn && !a?.checkOutAt ? (
              <Button onClick={() => act.mutate("check_in")} disabled={act.isPending}>
                <LogInIcon /> {t("Check in")}
              </Button>
            ) : null}
            {checkedIn ? (
              <>
                {onBreak ? (
                  <Button variant="secondary" onClick={() => act.mutate("break_end")} disabled={act.isPending}>
                    <CoffeeIcon /> {t("End break")}
                  </Button>
                ) : (
                  breakTypes.map((b) => (
                    <Button
                      key={b.id}
                      variant="secondary"
                      onClick={() => act.mutate({ action: "break_start", breakTypeId: b.id })}
                      disabled={act.isPending}
                    >
                      <CoffeeIcon /> {b.name}
                      <span className="text-xs font-normal text-muted-foreground">
                        {t("{n} min", { n: b.maxMinutes })} · {b.paid ? t("Paid") : t("Unpaid")}
                      </span>
                    </Button>
                  ))
                )}
                <ConfirmButton
                  label={
                    <>
                      <LogOutIcon /> {t("Check out")}
                    </>
                  }
                  title={t("Check out for today?")}
                  description={t("You cannot check in again for this shift.")}
                  confirmLabel={t("Check out")}
                  onConfirm={() => act.mutateAsync("check_out").then(() => undefined)}
                />
              </>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("Recent days")}</CardTitle>
        </CardHeader>
        <CardContent>
          {history.data?.length ? (
            <div className="overflow-x-auto">
              <table className="data-table w-full text-sm">
                <thead className="text-start text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">{t("Day")}</th>
                    <th className="py-1 text-start font-medium">{t("Shift")}</th>
                    <th className="py-1 text-start font-medium">{t("In")}</th>
                    <th className="py-1 text-start font-medium">{t("Out")}</th>
                    <th className="py-1 text-start font-medium">{t("Breaks")}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.map((d) => (
                    <tr key={d.id} className="border-t">
                      <td className="py-1.5">{f.day(d.date)}</td>
                      <td className="py-1.5">{d.shiftName ?? "—"}</td>
                      <td className="py-1.5">
                        {f.time(d.checkInAt)}
                        {d.lateMinutes > 0 ? (
                          <Badge variant="destructive" className="ms-2">
                            {t("Late")}
                          </Badge>
                        ) : null}
                      </td>
                      <td className="py-1.5">{f.time(d.checkOutAt)}</td>
                      <td className="py-1.5">{t("{n} min", { n: d.breakMinutes })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={ClockIcon}>{t("No attendance yet.")}</Empty>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BreakTimer({ current, now }: { current: NonNullable<AttendanceDTO["currentBreak"]>; now: number }) {
  const t = useT();
  const used = Math.max(0, Math.floor((now - Date.parse(current.since)) / 60_000));
  const over = current.maxMinutes !== null && used > current.maxMinutes;
  return (
    <p className={over ? "text-sm font-medium text-red-700 dark:text-red-400" : "text-sm text-muted-foreground"}>
      {current.maxMinutes !== null
        ? t("{used} of {max} minutes ({paid})", {
            used,
            max: current.maxMinutes,
            paid: current.paid ? t("paid") : t("unpaid"),
          })
        : t("{used} minutes", { used })}
      {over ? ` · ${t("Over the limit")}` : ""}
    </p>
  );
}

function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function TeamFilter({ teams, value, onChange }: { teams: Option[]; value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <div className="grid gap-1">
      <Label htmlFor="ops-team">{t("Team")}</Label>
      <NativeSelect id="ops-team" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("Everyone I manage")}</option>
        {teams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

const EXTENSIONS = [30, 60, 120, 240] as const;

/** Extend or lift someone's post-shift lock (HR, Admins, Owner). */
function LockCell({ slug, row, tz }: { slug: string; row: BoardRowDTO; tz: string }) {
  const t = useT();
  const qc = useQueryClient();
  const f = useZonedFormat(tz);
  const [minutes, setMinutes] = useState<number>(60);
  const change = useMutation({
    mutationFn: (body: unknown) => api(`/api/w/${slug}/attendance/lock/${row.userId}`, { method: "POST", body }),
    onSuccess: (_d, body) => {
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") });
      toast.success(
        (body as { action: string }).action === "release"
          ? t("{name} is unlocked for the rest of this shift.", { name: row.name })
          : t("{name} has more time.", { name: row.name }),
      );
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const lock = row.lock;
  if (!lock) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">
        {lock.released
          ? t("Unlocked for this shift")
          : lock.locked
            ? t("Locked since {time}", { time: f.time(lock.lockAt) })
            : t("Locks at {time}", { time: f.time(lock.lockAt) })}
      </span>
      {!lock.released ? (
        <div className="flex flex-wrap items-center gap-1">
          <NativeSelect
            aria-label={t("More time for {name}", { name: row.name })}
            value={String(minutes)}
            onChange={(e) => setMinutes(Number(e.target.value))}
            className="h-8 w-24"
          >
            {EXTENSIONS.map((m) => (
              <option key={m} value={m}>
                {m < 60 ? t("{n} min", { n: m }) : t("{n} h", { n: m / 60 })}
              </option>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate({ action: "extend", minutes })}
          >
            <TimerIcon /> {t("Extend")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate({ action: "release" })}
            aria-label={t("Unlock {name}", { name: row.name })}
          >
            <LockOpenIcon /> {t("Unlock")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function TeamBoard({ slug, teams, canOverrideLock }: { slug: string; teams: Option[]; canOverrideLock: boolean }) {
  const t = useT();
  const [onlyMissing, setOnlyMissing] = useState(false);
  const me = useQuery({
    queryKey: keys.ops(slug, "attendance", "me"),
    queryFn: () => api<MyShiftDTO>(`/api/w/${slug}/attendance/me`),
  });
  const tz = me.data?.timeZone ?? "UTC";
  const [day, setDay] = useState("");
  const [teamId, setTeamId] = useState("");
  const shownDay = day || (me.data ? todayIn(tz) : "");
  const board = useQuery({
    queryKey: keys.ops(slug, "attendance", "board", shownDay, teamId),
    queryFn: () => api<{ day: string; rows: BoardRowDTO[] }>(`/api/w/${slug}/attendance/board?day=${shownDay}&teamId=${teamId}`),
    enabled: !!shownDay,
    refetchInterval: 60_000,
  });
  const f = useZonedFormat(tz);
  const allRows = board.data?.rows ?? [];
  const count = (flag: BoardRowDTO["flags"][number]) => allRows.filter((r) => r.flags.includes(flag)).length;
  const present = allRows.filter((r) => r.attendance).length;
  const rows = onlyMissing ? allRows.filter((r) => r.flags.includes("not_checked_in")) : allRows;
  const showLock = canOverrideLock && allRows.some((r) => r.lock);

  return (
    <section aria-labelledby="board-title" className="grid gap-4">
      <h3 id="board-title" className="sr-only">
        {t("Team board")}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="board-day">{t("Day")}</Label>
          <Input id="board-day" type="date" value={shownDay} onChange={(e) => setDay(e.target.value)} className="w-44" />
        </div>
        <TeamFilter teams={teams} value={teamId} onChange={setTeamId} />
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          {t("Only people who have not checked in")}
        </label>
        <Button variant="outline" asChild>
          <a href={`/api/w/${slug}/attendance/export?from=${shownDay}&to=${shownDay}&teamId=${teamId}`} download>
            <DownloadIcon /> {t("Export CSV")}
          </a>
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label={t("Present")} icon={UserCheckIcon} tone="success" value={present} />
        <StatCard label={t("Not checked in")} icon={LogInIcon} tone="warning" value={count("not_checked_in")} />
        <StatCard label={t("Late")} icon={AlarmClockIcon} tone="warning" value={count("late")} />
        <StatCard label={t("Absent")} icon={UserXIcon} tone="danger" value={count("absent")} />
        <StatCard label={t("On break")} icon={CoffeeIcon} tone="info" value={count("on_break")} />
      </div>
      {rows.length ? (
        <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
          <table className="data-table w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="p-2 text-start font-medium">{t("Name")}</th>
                <th className="p-2 text-start font-medium">{t("Shift")}</th>
                <th className="p-2 text-start font-medium">{t("In")}</th>
                <th className="p-2 text-start font-medium">{t("Out")}</th>
                <th className="p-2 text-start font-medium">{t("Breaks")}</th>
                <th className="p-2 text-start font-medium">{t("Flags")}</th>
                {showLock ? <th className="p-2 text-start font-medium">{t("Post-shift lock")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId} className="border-t">
                  <td className="p-2 font-medium">{r.name}</td>
                  <td className="p-2">{r.shift ? `${r.shift.name} (${f.time(r.shift.start)}–${f.time(r.shift.end)})` : "—"}</td>
                  <td className="p-2">
                    {f.time(r.attendance?.checkInAt)}
                    {r.attendance && r.attendance.lateMinutes > 0 ? ` (+${r.attendance.lateMinutes})` : ""}
                  </td>
                  <td className="p-2">{f.time(r.attendance?.checkOutAt)}</td>
                  <td className="p-2">{r.attendance ? t("{n} min", { n: r.attendance.breakMinutes }) : "—"}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {r.flags.map((flag) => (
                        <StatusPill key={flag} tone={FLAG_STYLE[flag].tone} icon={FLAG_STYLE[flag].icon}>
                          {t(FLAG_LABEL[flag])}
                        </StatusPill>
                      ))}
                    </div>
                  </td>
                  {showLock ? (
                    <td className="p-2">
                      <LockCell slug={slug} row={r} tz={tz} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>
          {board.isLoading
            ? t("Loading…")
            : onlyMissing && allRows.length
              ? t("Everyone on a shift right now has checked in.")
              : t("Nobody is rostered or checked in on this day.")}
        </Empty>
      )}
    </section>
  );
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function mondayOf(day: string) {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((wd + 6) % 7));
}

function Roster({ slug, teams }: { slug: string; teams: Option[] }) {
  const t = useT();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: keys.ops(slug, "attendance", "me"),
    queryFn: () => api<MyShiftDTO>(`/api/w/${slug}/attendance/me`),
  });
  const [from, setFrom] = useState("");
  const [teamId, setTeamId] = useState("");
  const week = from || (me.data ? mondayOf(todayIn(me.data.timeZone)) : "");
  const shifts = useQuery({
    queryKey: keys.ops(slug, "attendance", "shifts"),
    queryFn: () => api<ShiftDTO[]>(`/api/w/${slug}/attendance/shifts`),
  });
  const roster = useQuery({
    queryKey: keys.ops(slug, "attendance", "roster", week, teamId),
    queryFn: () => api<RosterDTO>(`/api/w/${slug}/attendance/roster?from=${week}&days=7&teamId=${teamId}`),
    enabled: !!week,
  });
  const f = useZonedFormat("UTC");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkShift, setBulkShift] = useState("");
  const [days, setDays] = useState<Set<number>>(new Set([1, 2, 3, 4, 5]));
  const save = useMutation({
    mutationFn: (body: unknown) => api(`/api/w/${slug}/attendance/roster`, { method: "PUT", body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") }),
    onError: (e) => toast.error((e as Error).message),
  });
  const shiftName = (id: string) => shifts.data?.find((s) => s.id === id)?.name ?? "";
  const data = roster.data;
  const WEEKDAYS = [t("Sun"), t("Mon"), t("Tue"), t("Wed"), t("Thu"), t("Fri"), t("Sat")];

  return (
    <section aria-labelledby="roster-title" className="grid gap-4">
      <h3 id="roster-title" className="sr-only">
        {t("Roster")}
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <Button variant="outline" onClick={() => setFrom(addDays(week, -7))} disabled={!week}>
          {t("Previous week")}
        </Button>
        <Button variant="outline" onClick={() => setFrom(addDays(week, 7))} disabled={!week}>
          {t("Next week")}
        </Button>
        <TeamFilter teams={teams} value={teamId} onChange={setTeamId} />
      </div>

      {data?.canEdit ? (
        <form
          className="flex flex-wrap items-end gap-3 rounded-md border p-3"
          aria-label={t("Plan the selected people")}
          onSubmit={(e) => {
            e.preventDefault();
            if (!selected.size) return toast.error(t("Choose people in the table first."));
            save.mutate(
              { userIds: [...selected], shiftId: bulkShift || null, from: week, to: addDays(week, 6), weekdays: [...days] },
              { onSuccess: () => toast.success(t("Roster updated.")) },
            );
          }}
        >
          <p className="w-full text-sm text-muted-foreground">{t("{n} selected", { n: selected.size })}</p>
          <div className="grid gap-1">
            <Label htmlFor="bulk-shift">{t("Shift")}</Label>
            <NativeSelect id="bulk-shift" value={bulkShift} onChange={(e) => setBulkShift(e.target.value)}>
              <option value="">{t("Off")}</option>
              {shifts.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1 text-sm font-medium">{t("Days")}</legend>
            {WEEKDAYS.map((label, i) => (
              <label key={label} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={days.has(i)}
                  onChange={(e) => {
                    const next = new Set(days);
                    if (e.target.checked) next.add(i);
                    else next.delete(i);
                    setDays(next);
                  }}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <Button type="submit" disabled={save.isPending}>
            {t("Apply to this week")}
          </Button>
        </form>
      ) : null}

      {data && data.people.length ? (
        <div className="max-h-[75vh] overflow-auto rounded-xl border bg-card shadow-card">
          <table className="data-table w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {data.canEdit ? (
                  <th className="w-8 p-2">
                    <input
                      type="checkbox"
                      aria-label={t("Select everyone")}
                      checked={selected.size === data.people.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(data.people.map((p) => p.userId)) : new Set())}
                    />
                  </th>
                ) : null}
                <th className="p-2 text-start font-medium">{t("Name")}</th>
                {data.days.map((d) => (
                  <th key={d} className="p-2 text-start font-medium">
                    {f.day(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.userId} className="border-t">
                  {data.canEdit ? (
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={t("Select {name}", { name: p.name })}
                        checked={selected.has(p.userId)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(p.userId);
                          else next.delete(p.userId);
                          setSelected(next);
                        }}
                      />
                    </td>
                  ) : null}
                  <td className="p-2 font-medium whitespace-nowrap">{p.name}</td>
                  {data.days.map((d) => {
                    const current = data.entries[p.userId]?.[d] ?? "";
                    return (
                      <td key={d} className="p-1">
                        {data.canEdit ? (
                          <NativeSelect
                            aria-label={t("{name} on {day}", { name: p.name, day: f.day(d) })}
                            value={current}
                            className="h-8 min-w-24 text-xs"
                            onChange={(e) =>
                              save.mutate({ userIds: [p.userId], shiftId: e.target.value || null, from: d, to: d })
                            }
                          >
                            <option value="">{t("Off")}</option>
                            {shifts.data?.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </NativeSelect>
                        ) : (
                          <span className="text-xs">{current ? shiftName(current) : t("Off")}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{roster.isLoading ? t("Loading…") : t("Nobody to plan here.")}</Empty>
      )}
    </section>
  );
}

function Shifts({ slug }: { slug: string }) {
  const t = useT();
  const qc = useQueryClient();
  const shifts = useQuery({
    queryKey: keys.ops(slug, "attendance", "shifts"),
    queryFn: () => api<ShiftDTO[]>(`/api/w/${slug}/attendance/shifts`),
  });
  const [editing, setEditing] = useState<ShiftDTO | "new" | null>(null);
  const archive = useMutation({
    mutationFn: (id: string) => api(`/api/w/${slug}/attendance/shifts/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") }),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <section aria-labelledby="shifts-title" className="grid gap-4">
      <div className="flex items-center justify-between">
        <h3 id="shifts-title" className="font-semibold">
          {t("Shifts")}
        </h3>
        <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
          <PlusIcon /> {t("New shift")}
        </Button>
      </div>
      {editing ? <ShiftForm slug={slug} shift={editing === "new" ? null : editing} onDone={() => setEditing(null)} /> : null}
      {shifts.data?.length ? (
        <ul className="grid gap-2">
          {shifts.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.name}</p>
                <p className="text-sm text-muted-foreground">
                  {minutesToClock(s.startMinute)}–{minutesToClock(s.endMinute)} · {t("{n} minutes' grace", { n: s.graceMinutes })}{" "}
                  · {t("{n} minutes of breaks", { n: s.breakMinutes })}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={t("Edit {name}", { name: s.name })}>
                <PencilIcon />
              </Button>
              <ConfirmButton
                label={<ArchiveIcon />}
                ariaLabel={t("Archive {name}", { name: s.name })}
                title={t("Archive this shift?")}
                description={t("It is removed from today's and future roster days. Past attendance keeps its times.")}
                confirmLabel={t("Archive")}
                destructive
                onConfirm={() => archive.mutateAsync(s.id).then(() => undefined)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={TimerIcon}>{t("No shifts yet.")}</Empty>
      )}
    </section>
  );
}

function ShiftForm({ slug, shift, onDone }: { slug: string; shift: ShiftDTO | null; onDone: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [name, setName] = useState(shift?.name ?? "");
  const [start, setStart] = useState(minutesToClock(shift?.startMinute ?? 9 * 60));
  const [end, setEnd] = useState(minutesToClock(shift?.endMinute ?? 18 * 60));
  const [grace, setGrace] = useState(String(shift?.graceMinutes ?? 10));
  const [breaks, setBreaks] = useState(String(shift?.breakMinutes ?? 60));
  const save = useMutation({
    mutationFn: () =>
      api(`/api/w/${slug}/attendance/shifts${shift ? `/${shift.id}` : ""}`, {
        method: shift ? "PATCH" : "POST",
        body: {
          name,
          startMinute: clockToMinutes(start),
          endMinute: clockToMinutes(end),
          graceMinutes: Number(grace),
          breakMinutes: Number(breaks),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") });
      onDone();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <form
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-5"
      aria-label={shift ? t("Edit shift") : t("New shift")}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="shift-name">{t("Name")}</Label>
        <Input id="shift-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="shift-start">{t("Starts")}</Label>
        <Input id="shift-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="shift-end">{t("Ends")}</Label>
        <Input id="shift-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="shift-grace">{t("Grace (minutes)")}</Label>
        <Input id="shift-grace" type="number" min={0} max={120} value={grace} onChange={(e) => setGrace(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="shift-breaks">{t("Breaks (minutes)")}</Label>
        <Input id="shift-breaks" type="number" min={0} max={240} value={breaks} onChange={(e) => setBreaks(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-3 sm:self-end">
        {t("A shift that ends before it starts runs past midnight.")}
      </p>
      <div className="flex gap-2 sm:col-span-5">
        <Button type="submit" disabled={save.isPending}>
          {t("Save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}
