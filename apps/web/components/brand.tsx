import { cn } from "@/lib/utils";

export const APP_NAME = "Nightrr";
export const APP_MAKER = "by Life BPO";

/**
 * The Nightrr mark: a call-centre headset on a teal tile, with a voice level between the ear cups and an amber
 * "live" light on the microphone. `animated` plays the loader motion (band draws in, voice level moves, light pulses).
 * Gradient ids are shared: every copy defines the same gradients, so duplicates on one page are harmless.
 */
export function BrandMark({ className = "size-8", animated = false }: { className?: string; animated?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={cn(animated && "nr-animated", className)} aria-hidden="true">
      <defs>
        <linearGradient id="nr-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2DD4BF" />
          <stop offset="0.45" stopColor="#0F766E" />
          <stop offset="1" stopColor="#042F2E" />
        </linearGradient>
        <linearGradient id="nr-shine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#nr-tile)" />
      <path d="M1 15A14 14 0 0 1 15 1h34a14 14 0 0 1 14 14v9C44 30 20 30 1 22z" fill="url(#nr-shine)" />
      <path
        className="nr-band"
        pathLength={1}
        d="M14 37v-4a18 18 0 0 1 36 0v4"
        stroke="#F0FDFA"
        strokeWidth="4.5"
        strokeLinecap="round"
        fill="none"
      />
      <rect x="8.5" y="31" width="10.5" height="16" rx="5" fill="#F0FDFA" />
      <rect x="45" y="31" width="10.5" height="16" rx="5" fill="#F0FDFA" />
      <rect className="nr-bar nr-bar-1" x="25" y="35" width="3.4" height="9" rx="1.7" fill="#99F6E4" />
      <rect className="nr-bar nr-bar-2" x="30.3" y="31" width="3.4" height="17" rx="1.7" fill="#F0FDFA" />
      <rect className="nr-bar nr-bar-3" x="35.6" y="34" width="3.4" height="11" rx="1.7" fill="#99F6E4" />
      <path d="M50.2 47c0 5.6-4.6 9-10.4 9H37" stroke="#F0FDFA" strokeWidth="3" strokeLinecap="round" fill="none" />
      <circle className="nr-live" cx="34.5" cy="56" r="3.4" fill="#FBBF24" />
    </svg>
  );
}

/** "Nightrr" with "by Life BPO" under it, beside the mark. */
export function BrandLockup({ className, markClassName = "size-10" }: { className?: string; markClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <BrandMark className={markClassName} />
      <span className="flex flex-col leading-none">
        <span className="text-2xl font-extrabold tracking-tight">
          Night<span className="text-primary">rr</span>
        </span>
        <span className="mt-1 text-[10px] font-semibold tracking-[0.22em] text-muted-foreground uppercase">{APP_MAKER}</span>
      </span>
    </span>
  );
}

/**
 * The loader: the Nightrr mark in motion. Inside a partner agency's portal ([data-portal]) the mark is hidden and
 * only the neutral voice level shows, so agency people never see the company brand.
 */
export function NightrrLoader({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={cn("flex flex-col items-center gap-3", className)}>
      <BrandMark animated className="nr-brand-only size-14" />
      <span className="nr-brand-only text-[10px] font-semibold tracking-[0.28em] text-muted-foreground uppercase">
        {APP_MAKER}
      </span>
      <span className="nightrr-wave flex h-4 items-center gap-[3px]" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="sr-only">{label}…</span>
    </div>
  );
}
