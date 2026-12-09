"use client";

import type { CustomStatusDTO } from "@teamhub/core/realtime-types";
import { create } from "zustand";

/** Custom statuses ("🍔 At lunch") by user id, seeded from the member list and kept current over the socket. */
export const useCustomStatus = create<{
  byId: Record<string, CustomStatusDTO | null>;
  merge: (s: Record<string, CustomStatusDTO | null>) => void;
}>((set) => ({
  byId: {},
  merge: (s) => set((prev) => ({ byId: { ...prev.byId, ...s } })),
}));

/** The status if it has not expired. */
export function activeStatus(s: CustomStatusDTO | null | undefined, now = Date.now()): CustomStatusDTO | null {
  if (!s) return null;
  if (s.expiresAt && new Date(s.expiresAt).getTime() <= now) return null;
  return s;
}

export function useStatusOf(userId: string | undefined): CustomStatusDTO | null {
  return activeStatus(useCustomStatus((s) => (userId ? s.byId[userId] : null)));
}
