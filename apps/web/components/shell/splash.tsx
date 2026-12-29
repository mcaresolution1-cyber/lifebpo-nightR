"use client";

import { useEffect, useState } from "react";
import { APP_MAKER, BrandMark } from "@/components/brand";

/**
 * The start-up screen: the Nightrr mark animates in with the name, then fades away once the app is ready. Shown on
 * a full load (opening or refreshing the app), never on in-app navigation. It does not take clicks, so it never
 * blocks anyone, and it is skipped for people who ask for reduced motion.
 */
export function Splash() {
  const [phase, setPhase] = useState<"on" | "leaving" | "gone">("on");
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leave = window.setTimeout(() => setPhase("leaving"), still ? 0 : 1100);
    const done = window.setTimeout(() => setPhase("gone"), still ? 0 : 1550);
    return () => {
      window.clearTimeout(leave);
      window.clearTimeout(done);
    };
  }, []);
  if (phase === "gone") return null;
  return (
    <div
      aria-hidden="true"
      data-testid="splash"
      className={`nr-splash pointer-events-none fixed inset-0 z-[100] grid place-items-center bg-background ${phase === "leaving" ? "nr-splash-leave" : ""}`}
    >
      <div className="flex flex-col items-center gap-5">
        <BrandMark animated className="nr-splash-mark size-24" />
        <div className="nr-splash-word flex flex-col items-center leading-none">
          <span className="text-4xl font-extrabold tracking-tight">
            Night<span className="text-primary">rr</span>
          </span>
          <span className="mt-2 text-[11px] font-semibold tracking-[0.3em] text-muted-foreground uppercase">{APP_MAKER}</span>
        </div>
      </div>
    </div>
  );
}
