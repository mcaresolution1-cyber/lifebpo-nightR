"use client";

import { Direction, Tooltip as T } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

export const TooltipProvider = T.Provider;

export function Tooltip({
  label,
  side = "right",
  children,
}: {
  label: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  children: React.ReactNode;
}) {
  // "left" and "right" mean start and end, so tooltips mirror in right-to-left languages.
  const rtl = Direction.useDirection() === "rtl";
  const placed = rtl && side === "left" ? "right" : rtl && side === "right" ? "left" : side;
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={placed}
          sideOffset={6}
          className={cn("z-50 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-sm animate-in fade-in-0")}
        >
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
