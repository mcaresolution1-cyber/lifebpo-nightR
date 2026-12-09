"use client";

import { animate, useMotionValue, useReducedMotion, useTransform, motion } from "motion/react";
import { useEffect, useRef } from "react";

const plain = (n: number) => Math.round(n).toLocaleString();

/**
 * A number that counts to its new value instead of snapping (about half a second). It starts at its first value
 * (no count-up on page load), stays readable to screen readers as the final value, and snaps when reduced motion
 * is asked for.
 */
export function AnimatedNumber({
  value,
  format = plain,
  className,
  duration = 0.6,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
  duration?: number;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const text = useTransform(mv, format);
  const first = useRef(true);
  useEffect(() => {
    if (first.current || reduce) {
      first.current = false;
      mv.set(value);
      return;
    }
    const controls = animate(mv, value, { duration, ease: [0.22, 1, 0.36, 1] });
    return () => controls.stop();
  }, [value, reduce, duration, mv]);
  return (
    <span className={className}>
      <motion.span aria-hidden className="tabular-nums">
        {text}
      </motion.span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
