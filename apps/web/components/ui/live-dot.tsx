import { cn } from "@/lib/utils";

/** A softly pulsing dot for live data (static when reduced motion is asked for). */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex size-2", className)} aria-hidden>
      <span className="live-ping absolute inline-flex size-full rounded-full bg-current" />
      <span className="relative inline-flex size-2 rounded-full bg-current" />
    </span>
  );
}
