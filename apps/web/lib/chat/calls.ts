"use client";

import type { CallDTO, CallJoinDTO } from "@teamhub/core/realtime-types";
import { create } from "zustand";
import { api } from "./api-client";

export interface Ringing {
  call: CallDTO;
  fromName: string;
}

interface CallState {
  /** The call I am in, with what the browser needs to connect to it. */
  joined: (CallJoinDTO & { slug: string }) | null;
  /** A call ringing for me. */
  ringing: Ringing | null;
  minimized: boolean;
  setRinging: (r: Ringing | null) => void;
  setMinimized: (on: boolean) => void;
  /** Starts a call in a conversation, or joins the one going. Leaves any other call first. */
  join: (slug: string, conversationId: string, kind: "AUDIO" | "VIDEO") => Promise<void>;
  /** Hangs up. Safe to call twice. */
  leave: () => Promise<void>;
  /** The call ended or I was removed from it elsewhere: close it here without telling the server. */
  drop: () => void;
}

export const useCalls = create<CallState>((set, get) => ({
  joined: null,
  ringing: null,
  minimized: false,
  setRinging: (ringing) => set({ ringing }),
  setMinimized: (minimized) => set({ minimized }),
  async join(slug, conversationId, kind) {
    const current = get().joined;
    if (current?.call.conversationId === conversationId) {
      set({ minimized: false });
      return;
    }
    if (current) await get().leave();
    const res = await api<CallJoinDTO>(`/api/w/${slug}/conversations/${conversationId}/call`, {
      method: "POST",
      body: { kind },
    });
    const ringing = get().ringing;
    set({
      joined: { ...res, slug },
      minimized: false,
      ringing: ringing?.call.id === res.call.id ? null : ringing,
    });
  },
  async leave() {
    const current = get().joined;
    if (!current) return;
    set({ joined: null, minimized: false });
    await api(`/api/w/${current.slug}/calls/${current.call.id}/leave`, { method: "POST" }).catch(() => {});
  },
  drop: () => set({ joined: null, minimized: false }),
}));
