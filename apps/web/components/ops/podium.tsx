"use client";

import { CrownIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { UserAvatar } from "@/components/ui/avatar";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

/*
 * The leaderboard podium, shared by the team Leaderboard and the CRM sales board: #1 in the middle on the tallest
 * gold step, #2 and #3 either side. Cards slide to new places (spring) and numbers count to new values; a short
 * confetti burst marks someone entering the top three or earning a new star during a live update.
 */

export const SPRING = { type: "spring", stiffness: 420, damping: 38, mass: 0.9 } as const;

export interface PodiumEntry {
  id: string;
  name: string;
  image: string | null;
  rank: number;
  value: number;
  format?: (n: number) => string;
  /** Stars, movement and similar, under the name. */
  badges?: ReactNode;
  /** One line under the score. */
  caption?: ReactNode;
}

const PLACE = {
  1: {
    order: "sm:order-2",
    height: "h-24 sm:h-28",
    card: "border-gold/60 shadow-[0_0_0_4px_color-mix(in_oklch,var(--gold)_16%,transparent),0_18px_40px_-16px_color-mix(in_oklch,var(--gold)_55%,transparent)]",
    avatar: "size-16 sm:size-[72px]",
    score: "text-5xl sm:text-[52px] sm:leading-[56px]",
  },
  2: {
    order: "sm:order-1",
    height: "h-16 sm:h-20",
    card: "",
    avatar: "size-14",
    score: "text-4xl sm:text-[40px] sm:leading-[44px]",
  },
  3: {
    order: "sm:order-3",
    height: "h-12 sm:h-14",
    card: "",
    avatar: "size-14",
    score: "text-4xl sm:text-[40px] sm:leading-[44px]",
  },
} as const;

/** Colours follow the rank, not the position, so people tied for first all get gold. */
const MEDAL = {
  1: {
    step: "bg-gradient-to-b from-gold/45 to-gold/5 text-[oklch(0.55_0.12_80)] dark:text-gold",
    ring: "bg-gold",
    badge: "",
  },
  2: {
    step: "bg-gradient-to-b from-silver/45 to-silver/5 text-[oklch(0.5_0.01_250)] dark:text-silver",
    ring: "bg-silver",
    badge: "bg-silver/30",
  },
  3: {
    step: "bg-gradient-to-b from-bronze/45 to-bronze/5 text-[oklch(0.5_0.1_55)] dark:text-bronze",
    ring: "bg-bronze",
    badge: "bg-bronze/25 text-bronze",
  },
} as const;

export function Podium({
  entries,
  celebrate,
  label,
}: {
  /** Up to three people, best first. */
  entries: PodiumEntry[];
  celebrate: { ids: Set<string>; at: number };
  label: string;
}) {
  const t = useT();
  return (
    <section aria-label={label} className="rounded-xl border bg-card px-4 pt-8 shadow-card sm:px-6 sm:pt-10">
      <ol className="mx-auto grid max-w-3xl grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_1.15fr_1fr]">
        {([1, 2, 3] as const).map((place) => {
          const r = entries[place - 1];
          const p = PLACE[place];
          const m = MEDAL[r ? (Math.min(r.rank, 3) as 1 | 2 | 3) : place];
          if (!r)
            return (
              <li key={`empty-${place}`} className={cn("hidden flex-col items-center gap-2 sm:flex", p.order)} aria-hidden>
                <div className="grid size-14 place-items-center rounded-full border-2 border-dashed text-muted-foreground">
                  {place}
                </div>
                <p className="text-xs text-muted-foreground">{t("Waiting for results")}</p>
                <div className={cn("w-full rounded-t-xl opacity-40", p.height, MEDAL[place].step)} />
              </li>
            );
          return (
            <motion.li
              layout
              layoutId={r.id}
              transition={SPRING}
              key={r.id}
              className={cn(
                "relative flex flex-col items-center gap-2 rounded-t-2xl border border-b-0 bg-card px-4 pt-6 text-center",
                p.order,
                p.card,
              )}
            >
              {r.rank === 1 ? (
                <span className="absolute -top-[18px] left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full bg-gold text-[oklch(0.3_0.06_80)] shadow-[0_4px_12px_-2px_color-mix(in_oklch,var(--gold)_60%,transparent)]">
                  <CrownIcon className="size-5" aria-hidden />
                </span>
              ) : (
                <span
                  className={cn("absolute start-3 top-3 grid size-7 place-items-center rounded-full text-xs font-bold", m.badge)}
                  aria-hidden
                >
                  {r.rank}
                </span>
              )}
              {celebrate.ids.has(r.id) ? <Confetti key={celebrate.at} /> : null}
              <span className={cn("rounded-full p-[3px]", m.ring)}>
                <UserAvatar name={r.name} image={r.image} className={cn("rounded-full border-2 border-card bg-card", p.avatar)} />
              </span>
              <p className="mt-1 max-w-full truncate font-semibold">
                <span className="sr-only">{t("Place {n}", { n: r.rank })}: </span>
                {r.name}
              </p>
              {r.badges ? <div className="flex items-center gap-2">{r.badges}</div> : null}
              <AnimatedNumber value={r.value} format={r.format} className={cn("font-bold tracking-tight", p.score)} />
              {r.caption ? <p className="text-xs text-muted-foreground">{r.caption}</p> : null}
              <div
                className={cn(
                  "-mx-4 mt-3 grid w-[calc(100%+2rem)] place-items-center rounded-t-xl text-2xl font-extrabold",
                  p.height,
                  m.step,
                )}
                aria-hidden
              >
                {r.rank}
              </div>
            </motion.li>
          );
        })}
      </ol>
    </section>
  );
}

const CONFETTI_COLORS = ["var(--gold)", "var(--primary)", "var(--highlight)", "var(--danger)", "var(--success)"];

/** A short one-time burst; nothing at all when reduced motion is asked for. Purely decorative. */
function Confetti() {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <span className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
      {Array.from({ length: 18 }, (_, i) => {
        const angle = (i / 18) * Math.PI * 2;
        const dist = 60 + (i % 3) * 22;
        return (
          <motion.span
            key={i}
            className="absolute top-1/4 left-1/2 h-2.5 w-1.5 rounded-[2px]"
            style={{ background: CONFETTI_COLORS[i % CONFETTI_COLORS.length] }}
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }}
            animate={{
              x: Math.cos(angle) * dist,
              y: Math.sin(angle) * dist + 30,
              opacity: 0,
              rotate: (i % 2 ? 1 : -1) * 220,
              scale: 0.8,
            }}
            transition={{ duration: 1.3, ease: "easeOut" }}
          />
        );
      })}
    </span>
  );
}

/**
 * Who to celebrate: people who moved into the top three, or whose level (stars) went up, since the last live update
 * of the same board. Never on first load or when switching boards.
 */
export function useCelebrations(boardKey: string, top: string[] | undefined, levels?: Map<string, number>) {
  const last = useRef<{ key: string; top: Set<string>; levels: Map<string, number> } | null>(null);
  const [burst, setBurst] = useState<{ ids: Set<string>; at: number }>({ ids: new Set(), at: 0 });
  const topKey = top?.join(",");
  const levelKey = levels ? [...levels].map(([k, v]) => `${k}:${v}`).join(",") : "";
  useEffect(() => {
    if (top === undefined) return;
    const now = { key: boardKey, top: new Set(top), levels: new Map(levels ?? []) };
    const prev = last.current;
    last.current = now;
    if (!prev || prev.key !== boardKey) return;
    const ids = new Set(
      [...now.top]
        .filter((id) => !prev.top.has(id))
        .concat([...now.levels].filter(([id, n]) => n > (prev.levels.get(id) ?? 0)).map(([id]) => id)),
    );
    if (!ids.size) return;
    const at = Date.now();
    setBurst({ ids, at });
    const timer = setTimeout(() => setBurst((b) => (b.at === at ? { ids: new Set(), at: 0 } : b)), 1800);
    return () => clearTimeout(timer);
    // topKey and levelKey stand for top and levels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardKey, topKey, levelKey]);
  return burst;
}
