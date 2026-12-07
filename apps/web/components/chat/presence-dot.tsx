"use client";

import type { PresenceState } from "@teamhub/core/realtime-types";
import { usePresence } from "@/lib/chat/stores";
import { cn } from "@/lib/utils";

const STYLE: Record<PresenceState, string> = {
  online: "bg-success",
  away: "bg-warning",
  busy: "bg-destructive",
  offline: "border-2 border-muted-foreground/60 bg-transparent",
};

export const PRESENCE_LABEL: Record<PresenceState, string> = { online: "Online", away: "Away", busy: "Busy", offline: "Offline" };

export function usePresenceOf(userId: string | undefined): PresenceState {
  return usePresence((s) => (userId ? (s.states[userId] ?? "offline") : "offline"));
}

/** Small status dot. Pass `overlay` to pin it to the corner of an avatar. */
export function PresenceDot({ userId, overlay = false, className }: { userId: string; overlay?: boolean; className?: string }) {
  const state = usePresenceOf(userId);
  return (
    <span
      role="img"
      aria-label={PRESENCE_LABEL[state]}
      title={PRESENCE_LABEL[state]}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        STYLE[state],
        overlay && "absolute -right-0.5 -bottom-0.5 ring-2 ring-sidebar",
        className,
      )}
    />
  );
}
