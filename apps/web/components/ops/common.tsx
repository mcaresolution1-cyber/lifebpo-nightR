"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { useLocale } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export interface Option {
  id: string;
  name: string;
}

/** Formats an instant as a time (and optionally a date) in the workspace's time zone. */
export function useZonedFormat(timeZone: string) {
  const locale = useLocale() === "ur" ? "ur-PK" : "en-GB";
  return {
    time: (iso: string | null | undefined) =>
      iso ? new Intl.DateTimeFormat(locale, { timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "—",
    dateTime: (iso: string | null | undefined) =>
      iso ? new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—",
    day: (day: string) =>
      new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(
        new Date(`${day}T00:00:00Z`),
      ),
  };
}

/** "HH:MM" for minutes after midnight. */
export const minutesToClock = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const clockToMinutes = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export { PageHeader } from "@/components/ui/page";

/** Simple accessible tab strip (buttons with aria-pressed; each panel is labelled by its heading). */
export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { value: T; label: string; icon?: LucideIcon }[];
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 [scrollbar-width:none]">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-pressed={value === tab.value}
          onClick={() => onChange(tab.value)}
          className={cn(
            "-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors [&_svg]:size-4",
            value === tab.value
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {tab.icon ? <tab.icon aria-hidden /> : null}
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** A compact empty state: icon, the message, optional help and action. */
export function Empty({
  children,
  icon,
  description,
  action,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return <EmptyState compact icon={icon} title={children} description={description} action={action} />;
}

/** Compact segmented choice (radio group): for two to four short options such as a measure or a period. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: LucideIcon }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex h-9 gap-1 rounded-full bg-muted p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-3.5",
            value === o.value
              ? "bg-card font-semibold text-foreground shadow-card"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.icon ? <o.icon aria-hidden /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}
