import { InboxIcon, type LucideIcon } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** "Nothing here yet": an icon, a heading, a line of help and, where it makes sense, the action that fills it. */
export function EmptyState({
  icon: Icon = InboxIcon,
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: LucideIcon;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-dashed text-center",
        compact ? "px-4 py-6" : "px-6 py-10",
        className,
      )}
    >
      <span
        className={cn(
          "relative mb-1 grid place-items-center rounded-2xl bg-primary/10 text-primary",
          compact ? "size-10" : "size-14",
        )}
        aria-hidden
      >
        <Icon className={compact ? "size-5" : "size-7"} />
        {compact ? null : <span className="absolute -inset-2 rounded-[22px] border border-dashed border-primary/30" />}
      </span>
      <p className={cn("font-semibold", compact ? "text-sm" : "text-base")}>{title}</p>
      {description ? <p className="max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
