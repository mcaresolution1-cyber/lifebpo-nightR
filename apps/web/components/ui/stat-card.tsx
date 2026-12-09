import { ArrowDownIcon, ArrowUpIcon, type LucideIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { AnimatedNumber } from "./animated-number";
import { IconTile, type Tone } from "./status-pill";

/** A figure with its label, icon and (when there is history to compare) a small up/down change. */
export function StatCard({
  label,
  value,
  icon,
  tone = "primary",
  format,
  suffix,
  change,
  changeLabel,
  className,
  children,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tone?: Tone;
  format?: (n: number) => string;
  suffix?: React.ReactNode;
  /** Difference from the comparison period; omitted when there is none. */
  change?: number | null;
  changeLabel?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn("grid content-start gap-2 rounded-xl border bg-card p-4 shadow-card sm:px-6 sm:py-5", className)}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</h3>
        <IconTile icon={icon} tone={tone} />
      </div>
      <p className="text-3xl leading-9 font-semibold tracking-tight">
        <AnimatedNumber value={value} format={format} />
        {suffix ? <span className="text-lg font-medium text-muted-foreground">{suffix}</span> : null}
      </p>
      {change !== undefined && change !== null ? <Trend change={change} label={changeLabel} /> : null}
      {children}
    </section>
  );
}

export function Trend({ change, label, className }: { change: number; label?: string; className?: string }) {
  const Icon = change > 0 ? ArrowUpIcon : ArrowDownIcon;
  return (
    <p className={cn("flex flex-wrap items-center gap-1 text-xs text-muted-foreground", className)}>
      {change === 0 ? (
        <span className="font-semibold">±0</span>
      ) : (
        <span className={cn("inline-flex items-center gap-0.5 font-semibold", change > 0 ? "text-success" : "text-danger")}>
          <Icon className="size-3.5" aria-hidden />
          <span className="sr-only">{change > 0 ? "up" : "down"}</span>
          {Math.abs(change)}
        </span>
      )}
      {label}
    </p>
  );
}
