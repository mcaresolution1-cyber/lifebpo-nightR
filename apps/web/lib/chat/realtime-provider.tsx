"use client";

import type {
  ClientToServerEvents,
  ConversationSummaryDTO,
  MessageDTO,
  NotificationDTO,
  NotificationPrefsDTO,
  ServerToClientEvents,
} from "@teamhub/core/realtime-types";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import { useT } from "@/lib/i18n/client";
import { AlarmClockIcon } from "lucide-react";
import { showDesktopNotification } from "@/lib/notify/desktop";
import { playSound } from "@/lib/notify/sounds";
import { useCustomStatus } from "@/lib/notify/status";
import { api, ApiError } from "./api-client";
import { useCalls } from "./calls";
import { applyMessageToList, applyReceipt, setCacheUser, setMyReadSeq, upsertMessages } from "./cache";
import { keys, type MessagesCache } from "./keys";
import { type OutboxItem, typingKey, useConnection, useOutbox, usePresence, useTyping, useUploadStatus } from "./stores";

export interface DrivePickerConfig {
  apiKey: string;
  clientId: string;
  appId: string;
}

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

interface ChatContext {
  socket: ChatSocket | null;
  slug: string;
  myId: string;
  /** Names for sender labels and previews (workspace members). */
  names: Record<string, string>;
  /** Sends everything queued in the outbox for this user. */
  flushOutbox: () => void;
  /** What my role allows in the composer. */
  perms: ChatPermissions;
  /** False when file storage is not configured: the attach button is hidden. */
  uploadsEnabled: boolean;
  /** False when no call server is configured: the call buttons are hidden. */
  callsEnabled: boolean;
  /** Bot accounts in this workspace (their messages carry a "Bot" label). */
  botIds: string[];
  /** Google Drive picker settings, or null when not set up. */
  drivePicker: DrivePickerConfig | null;
  /** The AI assistant is turned on and this member may use it. */
  assistant: boolean;
}

export interface ChatPermissions {
  mentionChannel: boolean;
  mentionAll: boolean;
}

const Ctx = createContext<ChatContext | null>(null);

export function useChat(): ChatContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useChat must be used inside ChatProvider");
  return ctx;
}

const ACK_TIMEOUT_MS = 10_000;

/** With several tabs open, only the first one to see a notification alerts. */
function claimOnce(messageId: string): boolean {
  try {
    const key = "teamhub-alerted";
    const seen = JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
    if (seen.includes(messageId)) return false;
    localStorage.setItem(key, JSON.stringify([messageId, ...seen].slice(0, 50)));
    return true;
  } catch {
    return true;
  }
}
const AWAY_AFTER_HIDDEN_MS = 5 * 60_000;
const AWAY_AFTER_IDLE_MS = 10 * 60_000;

function currentConversationId(pathname: string): string | null {
  return /\/c\/([0-9a-f-]{36})/.exec(pathname)?.[1] ?? null;
}

export function ChatProvider(props: {
  slug: string;
  myId: string;
  names: Record<string, string>;
  /** Socket server origin; empty means same origin (behind the reverse proxy). */
  realtimeUrl: string;
  perms: ChatPermissions;
  uploadsEnabled: boolean;
  callsEnabled: boolean;
  botIds: string[];
  /** Google Drive picker settings, or null when not set up. */
  drivePicker: DrivePickerConfig | null;
  /** The AI assistant is turned on and this member may use it. */
  assistant: boolean;
  children: ReactNode;
}) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <ChatProviderInner {...props} />
    </QueryClientProvider>
  );
}

function ChatProviderInner({
  slug,
  myId,
  names,
  realtimeUrl,
  perms,
  uploadsEnabled,
  callsEnabled,
  botIds,
  drivePicker,
  assistant,
  children,
}: {
  slug: string;
  myId: string;
  names: Record<string, string>;
  realtimeUrl: string;
  perms: ChatPermissions;
  uploadsEnabled: boolean;
  callsEnabled: boolean;
  botIds: string[];
  /** Google Drive picker settings, or null when not set up. */
  drivePicker: DrivePickerConfig | null;
  /** The AI assistant is turned on and this member may use it. */
  assistant: boolean;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  // Created idle; the lifecycle effect below connects it, so rendering stays free of side effects.
  const [socket] = useState<ChatSocket>(() =>
    io(realtimeUrl || "", {
      autoConnect: false,
      withCredentials: true,
      transports: ["websocket", "polling"],
    }),
  );
  setCacheUser(myId);
  const t = useT();
  const { data: prefs } = useQuery({
    queryKey: keys.prefs(slug),
    queryFn: () => api<NotificationPrefsDTO>(`/api/w/${slug}/me/prefs`),
    staleTime: Infinity,
  });
  const prefsRef = useRef(prefs);
  const tRef = useRef(t);
  const viewing = useRef<string | null>(null);
  const inFlight = useRef(new Set<string>());
  const deliveredTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Read through a ref so a refreshed member list never forces a socket reconnect.
  const namesRef = useRef(names);
  const flushRef = useRef<() => void>(() => {});
  const notifyRef = useRef<(n: NotificationDTO) => void>(() => {});

  // ── outbox flushing ────────────────────────────────────────
  function flush() {
    const { items, update, remove } = useOutbox.getState();
    for (const item of items) {
      if (item.senderId !== myId || item.status !== "pending" || inFlight.current.has(item.clientMsgId)) continue;
      inFlight.current.add(item.clientMsgId);
      update(item.clientMsgId, { status: "sending" });
      const done = (result: { ok: true; data: MessageDTO } | { ok: false; error: string; retry: boolean }) => {
        inFlight.current.delete(item.clientMsgId);
        if (result.ok) {
          upsertMessages(qc, result.data.conversationId, [result.data]);
          applyMessageToList(qc, item.workspaceSlug, result.data, { myId, viewing: true, senderName: namesRef.current[myId] });
          remove(item.clientMsgId);
        } else if (result.retry) {
          update(item.clientMsgId, { status: "pending" });
        } else {
          update(item.clientMsgId, { status: "failed", error: result.error });
        }
      };
      sendOne(item, socket, done);
    }
  }

  function sendOne(
    item: OutboxItem,
    s: ChatSocket | null,
    done: (r: { ok: true; data: MessageDTO } | { ok: false; error: string; retry: boolean }) => void,
  ) {
    const payload = {
      conversationId: item.conversationId,
      clientMsgId: item.clientMsgId,
      ...(item.content ? { content: item.content } : { body: item.body }),
      ...(item.parentId ? { parentId: item.parentId } : {}),
      ...(item.quotedId ? { quotedId: item.quotedId } : {}),
      ...(item.attachments?.length ? { attachmentIds: item.attachments.map((a) => a.id) } : {}),
    };
    if (s?.connected) {
      s.timeout(ACK_TIMEOUT_MS).emit("message:send", payload, (err: Error | null, res) => {
        if (err) return done({ ok: false, error: "Timed out", retry: true });
        done(res.ok ? res : { ok: false, error: res.error, retry: false });
      });
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return done({ ok: false, error: "Offline", retry: true });
    // Socket down but network up: HTTP fallback (same idempotent clientMsgId).
    api<MessageDTO>(`/api/w/${item.workspaceSlug}/conversations/${item.conversationId}/messages`, {
      method: "POST",
      body: payload,
    })
      .then((data) => done({ ok: true, data }))
      .catch((e) =>
        done({ ok: false, error: e instanceof Error ? e.message : "Failed", retry: !(e instanceof ApiError) || e.status >= 500 }),
      );
  }

  // ── incoming notifications ─────────────────────────────────
  // The server already applied mute, notification level and Do Not Disturb; here we only decide how to alert.
  function notify(n: NotificationDTO) {
    const p = prefsRef.current;
    // Messages in the chat I am reading need no alert; to-dos and reminders are not shown in the chat, so they always do.
    const aboutMessage = n.kind !== "todo" && n.kind !== "reminder" && n.kind !== "workflow" && n.kind !== "shift";
    const lookingAtIt =
      aboutMessage && viewing.current === n.conversationId && document.visibilityState === "visible" && document.hasFocus();
    if (lookingAtIt || !claimOnce(n.messageId ?? `${n.kind}:${n.url}:${n.body}`)) return;
    if (!p || p.sound !== "none") playSound(p?.sound ?? "chime");
    // A reminder stays on screen until it is dismissed or opened; everything else fades after a few seconds.
    // Shift notices (check in now, more time given) also stay until acted on; the shift gate dismisses them.
    const reminder = n.kind === "reminder" || n.kind === "shift";
    if (n.kind === "shift") void qc.invalidateQueries({ queryKey: keys.ops(slug, "attendance") });
    if (document.visibilityState === "visible") {
      toast(n.title, {
        id: n.kind === "shift" ? "shift-notice" : undefined,
        description: n.body,
        icon: reminder ? <AlarmClockIcon className="size-4 text-amber-600" aria-hidden /> : undefined,
        duration: reminder ? Infinity : undefined,
        closeButton: reminder,
        action: { label: tRef.current("Open"), onClick: () => router.push(n.url) },
      });
    }
    // In the background or behind another window (and for reminders, always): a system notification as well.
    if (p?.desktop && (reminder || document.visibilityState !== "visible" || !document.hasFocus())) {
      void showDesktopNotification(
        { title: n.title, body: n.body, tag: n.conversationId ?? n.kind, url: n.url, requireInteraction: reminder },
        (url) => router.push(url),
      );
    }
  }

  useLayoutEffect(() => {
    viewing.current = currentConversationId(pathname);
    namesRef.current = names;
    flushRef.current = flush;
    prefsRef.current = prefs;
    notifyRef.current = notify;
    tRef.current = t;
  });

  // ── socket lifecycle ───────────────────────────────────────
  useEffect(() => {
    const s = socket;
    const timers = deliveredTimers.current;
    const conn = useConnection.getState();
    conn.set("connecting");

    s.on("connect", () => useConnection.getState().set("connected"));
    s.on("disconnect", () => useConnection.getState().set("disconnected"));
    s.on("connect_error", (e) => {
      useConnection.getState().set("disconnected");
      if (e.message === "unauthorized") window.location.assign("/login");
    });
    const reconnecting = () => useConnection.getState().set("connecting");
    s.io.on("reconnect_attempt", reconnecting);

    s.on("ready", () => {
      // Catch up every conversation we have in memory, then refresh the list and resend queued messages.
      const loaded = qc
        .getQueriesData<MessagesCache>({ queryKey: ["messages"] })
        .filter(([, d]) => d)
        .map(([key, d]) => ({ id: String(key[1]), afterSeq: d!.messages.reduce((mx, m) => Math.max(mx, m.seq), 0) }));
      if (loaded.length) {
        s.emit("sync", { conversations: loaded }, (res) => {
          if (!res.ok) return;
          const byConv = new Map<string, MessageDTO[]>();
          for (const m of res.data) byConv.set(m.conversationId, [...(byConv.get(m.conversationId) ?? []), m]);
          for (const [id, msgs] of byConv) upsertMessages(qc, id, msgs);
        });
      }
      void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      void qc.invalidateQueries({ queryKey: keys.unreadTotals() });
      const mine = usePresence.getState().mine;
      if (mine !== "auto") s.emit("presence:set", { state: mine });
      const people = Object.keys(namesRef.current).slice(0, 500);
      if (people.length) {
        s.emit("presence:query", { userIds: people }, (res) => {
          if (res.ok) usePresence.getState().merge(res.data);
        });
      }
      flushRef.current();
    });

    s.on("message:new", (m) => {
      upsertMessages(qc, m.conversationId, [m]);
      if (m.senderId === myId) useOutbox.getState().remove(m.clientMsgId);
      const isViewing = viewing.current === m.conversationId && document.visibilityState === "visible";
      const found = applyMessageToList(qc, slug, m, {
        myId,
        viewing: isViewing,
        senderName: m.senderId ? namesRef.current[m.senderId] : null,
      });
      if (!found || qc.isFetching({ queryKey: keys.conversations(slug) }) > 0) {
        // Not in the list yet (e.g. a hidden DM reappearing), or a list refetch already in flight would overwrite
        // this update with older data: refetch (cancelling the stale request).
        void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      }
      void qc.invalidateQueries({ queryKey: keys.unreadTotals() });
      if (m.senderId && m.senderId !== myId) {
        useTyping.getState().set(typingKey(m.conversationId, m.parentId), m.senderId, false);
        clearTimeout(timers.get(m.conversationId));
        timers.set(
          m.conversationId,
          setTimeout(() => s.emit("message:delivered", { conversationId: m.conversationId, seq: m.seq }), 400),
        );
      }
    });

    s.on("message:updated", (m) => {
      upsertMessages(qc, m.conversationId, [m]);
      // Refresh the sidebar only when the edited or deleted message is the one previewed there.
      const listed = qc.getQueryData<ConversationSummaryDTO[]>(keys.conversations(slug))?.find((c) => c.id === m.conversationId);
      if (!m.parentId && listed?.lastMessage?.createdAt === m.createdAt) {
        void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      }
    });

    s.on("receipt:updated", (r) => {
      applyReceipt(qc, r);
      if (r.userId === myId) {
        setMyReadSeq(qc, slug, r.conversationId, r.lastReadSeq);
        void qc.invalidateQueries({ queryKey: keys.unreadTotals() });
      }
    });

    s.on("typing", (t) => useTyping.getState().set(typingKey(t.conversationId, t.threadId), t.userId, t.typing));
    s.on("attachment:updated", (a) => useUploadStatus.getState().set(a));
    s.on("favorites:changed", () => void qc.invalidateQueries({ queryKey: keys.favorites(slug) }));
    s.on("presence:changed", (p) => {
      const before = usePresence.getState().states[p.userId] ?? "offline";
      usePresence.getState().merge({ [p.userId]: p.state });
      // "Tell me when they come online" for coworkers on my watch list.
      if (before === "offline" && p.state !== "offline" && prefsRef.current?.watchUserIds.includes(p.userId)) {
        const name = namesRef.current[p.userId] ?? tRef.current("A coworker");
        const title = tRef.current("{name} is online", { name });
        toast(title);
        if (prefsRef.current.sound !== "none") playSound(prefsRef.current.sound);
        if (prefsRef.current.desktop && document.visibilityState !== "visible") {
          void showDesktopNotification({ title, body: "", tag: `online:${p.userId}`, url: `/w/${slug}/people` });
        }
      }
    });

    s.on("status:changed", ({ userId, status }) => useCustomStatus.getState().merge({ [userId]: status }));
    s.on("prefs:changed", (p) => qc.setQueryData(keys.prefs(slug), p));
    s.on("notification", (n) => notifyRef.current(n));
    s.on("todo:changed", () => void qc.invalidateQueries({ queryKey: ["todos", slug] }));
    s.on("todo:deleted", () => void qc.invalidateQueries({ queryKey: ["todos", slug] }));
    s.on("note:changed", (p) => void qc.invalidateQueries({ queryKey: keys.notes(p.conversationId) }));
    s.on("reminders:changed", () => void qc.invalidateQueries({ queryKey: keys.reminders(slug) }));
    s.on("ops:changed", ({ area }) => void qc.invalidateQueries({ queryKey: keys.ops(slug, area) }));
    s.on("crm:lead", () => void qc.invalidateQueries({ queryKey: keys.crm(slug) }));
    s.on("crm:board", () => void qc.invalidateQueries({ queryKey: keys.crm(slug, "board") }));
    // My CRM access changed (revoked, suspended, new code): the CRM pages re-check it on the server.
    s.on("crm:access", () => {
      if (window.location.pathname.startsWith(`/w/${slug}/crm`)) window.location.reload();
    });

    // ── calls ──
    s.on("call:updated", ({ conversationId, call }) => {
      qc.setQueryData(keys.call(conversationId), call);
      const calls = useCalls.getState();
      // The call I am in ended: close it here too.
      if (calls.joined?.call.conversationId === conversationId && (!call || call.id !== calls.joined.call.id)) calls.drop();
      // Stop ringing once the call ends or I answered it in another tab.
      const r = calls.ringing;
      if (r?.call.conversationId === conversationId && (!call || call.id !== r.call.id || call.participantIds.includes(myId)))
        calls.setRinging(null);
    });
    s.on("call:ring", ({ call, fromName }) => {
      const calls = useCalls.getState();
      if (calls.joined?.call.id === call.id) return;
      calls.setRinging({ call, fromName });
    });
    s.on("call:muted", ({ callId, byUserId }) => {
      if (useCalls.getState().joined?.call.id !== callId) return;
      toast(tRef.current("{name} muted your microphone.", { name: namesRef.current[byUserId] ?? tRef.current("The host") }));
    });
    s.on("call:declined", ({ callId, userId }) => {
      if (useCalls.getState().joined?.call.id !== callId) return;
      toast(tRef.current("{name} declined the call.", { name: namesRef.current[userId] ?? tRef.current("Someone") }));
    });

    s.on("conversation:changed", ({ conversationId }) => {
      void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      void qc.invalidateQueries({ queryKey: ["conversation", slug, conversationId] });
      void qc.invalidateQueries({ queryKey: keys.members(conversationId) });
      void qc.invalidateQueries({ queryKey: keys.unreadTotals() });
    });

    s.on("conversation:removed", ({ conversationId }) => {
      void qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      qc.removeQueries({ queryKey: keys.messages(conversationId) });
      if (useCalls.getState().joined?.call.conversationId === conversationId) useCalls.getState().drop();
      if (viewing.current === conversationId) {
        toast.info("You no longer have access to that conversation.");
        router.push(`/w/${slug}`);
      }
    });

    s.on("session:revoked", () => window.location.assign("/login"));
    s.on("session:check", () => {
      void fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((session: unknown) => {
          if (!session) window.location.assign("/login");
        })
        .catch(() => {});
    });

    s.connect();
    const typingPrune = setInterval(() => useTyping.getState().prune(), 2_000);
    const retry = setInterval(() => flushRef.current(), 5_000);
    const online = () => flushRef.current();
    window.addEventListener("online", online);

    return () => {
      clearInterval(typingPrune);
      clearInterval(retry);
      window.removeEventListener("online", online);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      s.io.off("reconnect_attempt", reconnecting);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [socket, qc, router, slug, myId]);

  // ── automatic away ─────────────────────────────────────────
  useEffect(() => {
    let away = false;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const setAway = (on: boolean) => {
      if (usePresence.getState().mine !== "auto" || away === on) return;
      away = on;
      socket.emit("presence:set", { state: on ? "away" : "online" });
    };
    const activity = () => {
      setAway(false);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => setAway(true), AWAY_AFTER_IDLE_MS);
    };
    const visibility = () => {
      clearTimeout(hiddenTimer);
      if (document.visibilityState === "hidden") hiddenTimer = setTimeout(() => setAway(true), AWAY_AFTER_HIDDEN_MS);
      else activity();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, activity, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    activity();
    return () => {
      for (const e of events) window.removeEventListener(e, activity);
      document.removeEventListener("visibilitychange", visibility);
      clearTimeout(hiddenTimer);
      clearTimeout(idleTimer);
    };
  }, [socket]);

  return (
    <Ctx.Provider
      value={{
        socket,
        slug,
        myId,
        names,
        perms,
        uploadsEnabled,
        callsEnabled,
        botIds,
        drivePicker,
        assistant,
        flushOutbox: () => flushRef.current(),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
