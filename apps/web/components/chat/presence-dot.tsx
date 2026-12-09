"use client";

import type { PresenceState } from "@teamhub/core/realtime-types";
import { usePresence } from "@/lib/chat/stores";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";

const STYLE: Record<PresenceState, string> = {
  online: "bg-success",
  away: "bg-warning",
  busy: "bg-destructive",
  offline: "border-2 border-muted-foreground/60 bg-transparent",
};

export const PRESENCE_LABEL: Record<PresenceState, string> = {
  online: msg("Online"),
  away: msg("Away"),
  busy: msg("Busy"),
  offline: msg("Offline"),
};

export function usePresenceOf(userId: string | undefined): PresenceState {
  return usePresence((s) => (userId ? (s.states[userId] ?? "offline") : "offline"));
}

/** Small status dot. Pass `overlay` to pin it to the corner of an avatar. */
export function PresenceDot({ userId, overlay = false, className }: { userId: string; overlay?: boolean; className?: string }) {
  const t = useT();
  const state = usePresenceOf(userId);
  const label = t(PRESENCE_LABEL[state]);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        STYLE[state],
        overlay && "absolute -end-0.5 -bottom-0.5 ring-2 ring-sidebar",
        className,
      )}
    />
  );
}
