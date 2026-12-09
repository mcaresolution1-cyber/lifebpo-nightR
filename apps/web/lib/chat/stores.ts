"use client";

import type { RichDoc } from "@teamhub/core/content";
import type { AttachmentDTO, PresenceState } from "@teamhub/core/realtime-types";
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

/** Typing is tracked per conversation, or per thread as `${conversationId}:${threadId}`. */
export const typingKey = (conversationId: string, threadId?: string | null) =>
  threadId ? `${conversationId}:${threadId}` : conversationId;

interface TypingStore {
  /** typingKey → userId → expiry timestamp */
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
  content?: RichDoc;
  parentId?: string;
  quotedId?: string;
  /** Already uploaded; shown with the pending message and sent by id. */
  attachments?: AttachmentDTO[];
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

// ── processed uploads ────────────────────────────────────────
/** Latest state of my unsent uploads, pushed by the server when scanning finishes. */
export const useUploadStatus = create<{ byId: Record<string, AttachmentDTO>; set: (a: AttachmentDTO) => void }>((set) => ({
  byId: {},
  set: (a) => set((s) => ({ byId: { ...s.byId, [a.id]: a } })),
}));

// ── jump to message ──────────────────────────────────────────
/** A message to scroll to and highlight once it is on screen (search results, links, quotes, pins). */
export const useJump = create<{
  target: { conversationId: string; messageId: string; at: number } | null;
  jump: (conversationId: string, messageId: string) => void;
  clear: () => void;
}>((set) => ({
  target: null,
  jump: (conversationId, messageId) => set({ target: { conversationId, messageId, at: Date.now() } }),
  clear: () => set({ target: null }),
}));

// ── reply with quote ─────────────────────────────────────────
export interface QuoteTarget {
  id: string;
  senderId: string | null;
  body: string;
}

/** The message being quoted in each composer (keyed by typingKey). */
export const useQuote = create<{
  byKey: Record<string, QuoteTarget>;
  set: (key: string, q: QuoteTarget | null) => void;
}>((set) => ({
  byKey: {},
  set: (key, q) =>
    set((s) => {
      const byKey = { ...s.byKey };
      if (q) byKey[key] = q;
      else delete byKey[key];
      return { byKey };
    }),
}));

/** Asks a composer to take focus (after choosing "Reply with quote"). */
export const useComposerFocus = create<{ key: string | null; at: number; request: (key: string) => void }>((set) => ({
  key: null,
  at: 0,
  request: (key) => set({ key, at: Date.now() }),
}));

/** Puts text into a composer (the assistant's "Use in message"). */
export const useComposerFill = create<{
  key: string | null;
  text: string;
  at: number;
  fill: (key: string, text: string) => void;
}>((set) => ({
  key: null,
  text: "",
  at: 0,
  fill: (key, text) => set({ key, text, at: Date.now() }),
}));
