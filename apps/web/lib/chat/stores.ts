"use client";

import type { PresenceState } from "@teamhub/core/realtime-types";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// ── connection ───────────────────────────────────────────────
export type ConnectionState = "connecting" | "connected" | "disconnected";

export const useConnection = create<{ state: ConnectionState; set: (s: ConnectionState) => void }>((set) => ({
  state: "connecting",
  set: (state) => set({ state }),
}));

// ── presence ─────────────────────────────────────────────────
interface PresenceStore {
  states: Record<string, PresenceState>;
  /** The status I chose. "auto" lets the app switch between online and away by activity. */
  mine: "auto" | "away" | "busy";
  merge: (s: Record<string, PresenceState>) => void;
  setMine: (m: "auto" | "away" | "busy") => void;
}

export const usePresence = create<PresenceStore>()(
  persist(
    (set) => ({
      states: {},
      mine: "auto",
      merge: (s) => set((prev) => ({ states: { ...prev.states, ...s } })),
      setMine: (mine) => set({ mine }),
    }),
    { name: "teamhub-presence", partialize: (s) => ({ mine: s.mine }) },
  ),
);

// ── typing ───────────────────────────────────────────────────
export const TYPING_TTL_MS = 6_000;

interface TypingStore {
  /** conversationId → userId → expiry timestamp */
  typing: Record<string, Record<string, number>>;
  set: (conversationId: string, userId: string, on: boolean) => void;
  prune: () => void;
}

export const useTyping = create<TypingStore>((set) => ({
  typing: {},
  set: (conversationId, userId, on) =>
    set((prev) => {
      const conv = { ...(prev.typing[conversationId] ?? {}) };
      if (on) conv[userId] = Date.now() + TYPING_TTL_MS;
      else delete conv[userId];
      return { typing: { ...prev.typing, [conversationId]: conv } };
    }),
  prune: () =>
    set((prev) => {
      const now = Date.now();
      let changed = false;
      const typing: TypingStore["typing"] = {};
      for (const [c, users] of Object.entries(prev.typing)) {
        const kept = Object.fromEntries(Object.entries(users).filter(([, exp]) => exp > now));
        if (Object.keys(kept).length !== Object.keys(users).length) changed = true;
        typing[c] = kept;
      }
      return changed ? { typing } : prev;
    }),
}));

// ── outbox (offline queue) ───────────────────────────────────
export interface OutboxItem {
  clientMsgId: string;
  conversationId: string;
  workspaceSlug: string;
  senderId: string;
  body: string;
  createdAt: string;
  status: "pending" | "sending" | "failed";
  error?: string;
}

interface OutboxStore {
  items: OutboxItem[];
  add: (item: Omit<OutboxItem, "status">) => void;
  update: (clientMsgId: string, patch: Partial<OutboxItem>) => void;
  remove: (clientMsgId: string) => void;
}

/** Unsent messages survive reloads and going offline; they are retried until the server accepts or rejects them. */
export const useOutbox = create<OutboxStore>()(
  persist(
    (set) => ({
      items: [],
      add: (item) => set((s) => ({ items: [...s.items, { ...item, status: "pending" }] })),
      update: (id, patch) => set((s) => ({ items: s.items.map((i) => (i.clientMsgId === id ? { ...i, ...patch } : i)) })),
      remove: (id) => set((s) => ({ items: s.items.filter((i) => i.clientMsgId !== id) })),
    }),
    {
      name: "teamhub-outbox",
      storage: createJSONStorage(() => localStorage),
      // Anything mid-flight when the page closed is retried.
      merge: (persisted, current) => ({
        ...current,
        items: ((persisted as { items?: OutboxItem[] })?.items ?? []).map((i) =>
          i.status === "sending" ? { ...i, status: "pending" } : i,
        ),
      }),
    },
  ),
);
