/**
 * Wall-clock helpers for a workspace time zone, without a date library: shifts, attendance days and leaderboard
 * periods are defined in local time, but stored as UTC instants.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function parts(tz: string, at: Date) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    });
    formatters.set(tz, f);
  }
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(at)) out[p.type] = p.value;
  return out;
}

/** The local calendar day ("YYYY-MM-DD") of an instant. */
export function localDay(tz: string, at: Date = new Date()): string {
  const p = parts(tz, at);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Minutes after local midnight. */
export function localMinute(tz: string, at: Date): number {
  const p = parts(tz, at);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** The zone's offset from UTC at an instant, in minutes (Karachi: +300). */
function offsetMinutes(tz: string, at: Date): number {
  const p = parts(tz, at);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The UTC instant of a local day plus minutes after its midnight (minutes may exceed a day). */
export function zonedInstant(tz: string, day: string, minute: number): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, 0, minute);
  // Two passes settle daylight-saving edges.
  let guess = naive - offsetMinutes(tz, new Date(naive)) * 60_000;
  guess = naive - offsetMinutes(tz, new Date(guess)) * 60_000;
  return new Date(guess);
}

/** "YYYY-MM-DD" shifted by whole days. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Day of the week of a "YYYY-MM-DD" (0 = Sunday). */
export function weekday(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** A "YYYY-MM-DD" as the Date Prisma stores in a @db.Date column. */
export function dayToDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function dateToDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** First local day of the period containing `day` (weeks start on Monday). */
export function periodStart(period: "DAY" | "WEEK" | "MONTH", day: string): string {
  if (period === "DAY") return day;
  if (period === "MONTH") return `${day.slice(0, 7)}-01`;
  return addDays(day, -((weekday(day) + 6) % 7));
}

export function periodEnd(period: "DAY" | "WEEK" | "MONTH", start: string): string {
  if (period === "DAY") return addDays(start, 1);
  if (period === "WEEK") return addDays(start, 7);
  const [y, m] = start.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}
