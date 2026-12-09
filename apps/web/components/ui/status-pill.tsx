import type { LucideIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** One tone per meaning; every pill also carries an icon and a word, so colour is never the only signal. */
export type Tone = "primary" | "success" | "warning" | "danger" | "info" | "highlight" | "neutral";

export const TONE: Record<Tone, string> = {
  primary: "bg-primary/12 text-primary",
  success: "bg-success/14 text-success",
  warning: "bg-warning/16 text-warning",
  danger: "bg-danger/12 text-danger",
  info: "bg-info/12 text-info",
  highlight: "bg-highlight/12 text-highlight",
  neutral: "bg-muted text-muted-foreground",
};

export function StatusPill({
  tone = "neutral",
  icon: Icon,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { tone?: Tone; icon?: LucideIcon }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full ps-2 pe-2.5 text-xs font-semibold whitespace-nowrap",
        !Icon && "ps-2.5",
        TONE[tone],
        className,
      )}
      {...props}
    >
      {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      {children}
    </span>
  );
}

/** A square tinted icon tile, used on stat cards and in empty states. */
export function IconTile({ icon: Icon, tone = "primary", className }: { icon: LucideIcon; tone?: Tone; className?: string }) {
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", TONE[tone], className)} aria-hidden>
      <Icon className="size-[18px]" />
    </span>
  );
}
