"use client";

import { HashIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { AnalyticsDay, AnalyticsDTO } from "@teamhub/core";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/chat/api-client";
import { cn } from "@/lib/utils";

const fmt = new Intl.NumberFormat("en");

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-md border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** A clean axis maximum: 1, 2 or 5 × a power of ten. */
function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p) as number;
}

const shortDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric" });

/** One series per day as columns, with a hover/focus readout. */
function DailyColumns({ title, days, value }: { title: string; days: AnalyticsDay[]; value: (d: AnalyticsDay) => number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...days.map(value)));
  const H = 140;
  const slot = 100 / days.length;
  const active = hover !== null ? days[hover] : null;
  return (
    <figure className="rounded-md border p-4" aria-label={title}>
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {active ? (
            <>
              <strong className="text-foreground">{fmt.format(value(active))}</strong> · {shortDate(active.date)}
            </>
          ) : (
            <>Total {fmt.format(days.reduce((a, d) => a + value(d), 0))}</>
          )}
        </span>
      </figcaption>
      <div className="mt-3 flex gap-2">
        <div
          className="flex flex-col justify-between text-end text-[11px] text-muted-foreground tabular-nums"
          style={{ height: H }}
        >
          <span>{fmt.format(max)}</span>
          <span>{fmt.format(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="relative flex-1" style={{ height: H }} onPointerLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((f) => (
            <div key={f} className="absolute inset-x-0 border-t border-border/70" style={{ top: `${f * 100}%` }} aria-hidden />
          ))}
          {days.map((d, i) => {
            const v = value(d);
            return (
              <button
                key={d.date}
                type="button"
                className="group absolute inset-y-0 flex items-end justify-center focus-visible:outline-none"
                style={{ left: `${i * slot}%`, width: `${slot}%` }}
                aria-label={`${shortDate(d.date)}: ${fmt.format(v)}`}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <span
                  className={cn(
                    "mx-[1px] block w-full max-w-6 rounded-t-[4px] bg-primary transition-opacity",
                    hover !== null && hover !== i && "opacity-40",
                    "group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  )}
                  style={{ height: v ? `${Math.max(2, (v / max) * 100)}%` : 0 }}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex justify-between ps-8 text-[11px] text-muted-foreground">
        <span>{shortDate(days[0]!.date)}</span>
        <span>{shortDate(days.at(-1)!.date)}</span>
      </div>
    </figure>
  );
}

export function Analytics({ slug, initial }: { slug: string; initial: AnalyticsDTO }) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  async function load(days: number) {
    setLoading(true);
    try {
      setData(await api<AnalyticsDTO>(`/api/w/${slug}/admin/analytics?days=${days}`));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const t = data.totals;
  return (
    <div className={cn("grid gap-4", loading && "opacity-60")} data-testid="analytics">
      <div className="flex gap-1" role="group" aria-label="Period">
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={data.days === d}
            onClick={() => void load(d)}
            className={cn(
              "rounded-md border px-3 py-1 text-sm",
              data.days === d ? "bg-secondary font-medium" : "text-muted-foreground hover:bg-accent",
            )}
          >
            Last {d} days
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Active people" value={fmt.format(t.activeUsers)} note={`of ${fmt.format(data.people)} members posted`} />
        <Tile label="Messages" value={fmt.format(t.messages)} note={`${fmt.format(Math.round(t.messages / data.days))} a day`} />
        <Tile label="To-dos created" value={fmt.format(t.todosCreated)} />
        <Tile
          label="To-dos done"
          value={fmt.format(t.todosDone)}
          note={t.completionRate === null ? undefined : `${Math.round(t.completionRate * 100)}% of those created`}
        />
        <Tile label="Overdue to-dos" value={fmt.format(t.overdue)} note="open, past their due date" />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <DailyColumns title="Messages per day" days={data.daily} value={(d) => d.messages} />
        <DailyColumns title="Active people per day" days={data.daily} value={(d) => d.activeUsers} />
        <DailyColumns title="To-dos completed per day" days={data.daily} value={(d) => d.todosDone} />
        <section className="rounded-md border p-4" aria-labelledby="top-channels">
          <h3 id="top-channels" className="text-sm font-medium">
            Busiest channels
          </h3>
          {data.topChannels.length === 0 ? (
            <EmptyState compact icon={HashIcon} title="No channel messages in this period" />
          ) : (
            <ul className="mt-3 grid gap-2">
              {data.topChannels.map((c) => (
                <li key={c.id} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2 text-sm">
                  <span className="truncate">#{c.name}</span>
                  <span className="h-3">
                    <span
                      className="block h-full rounded-e-[4px] bg-primary"
                      style={{ width: `${(c.messages / data.topChannels[0]!.messages) * 100}%` }}
                    />
                  </span>
                  <span className="tabular-nums">{fmt.format(c.messages)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <details className="rounded-md border">
        <summary className="cursor-pointer px-4 py-2 text-sm">Show the numbers as a table</summary>
        <div className="max-h-80 overflow-auto">
          <table className="data-table zebra w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                {["Day", "Messages", "Active people", "To-dos created", "To-dos done"].map((h) => (
                  <th key={h} className="px-3 py-1.5 text-start font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...data.daily].reverse().map((d) => (
                <tr key={d.date} className="border-t tabular-nums">
                  <td className="px-3 py-1.5">{d.date}</td>
                  <td className="px-3 py-1.5">{d.messages}</td>
                  <td className="px-3 py-1.5">{d.activeUsers}</td>
                  <td className="px-3 py-1.5">{d.todosCreated}</td>
                  <td className="px-3 py-1.5">{d.todosDone}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
