"use client";

import type { CallDTO, ConversationSummaryDTO, MessageDTO } from "@teamhub/core/realtime-types";
import { useQuery } from "@tanstack/react-query";
import { PhoneIcon, PhoneIncomingIcon, PhoneMissedIcon, PhoneOffIcon, VideoIcon } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { useCalls } from "@/lib/chat/calls";
import { useConversations } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { playSound } from "@/lib/notify/sounds";
import { cn } from "@/lib/utils";
import { clockTime, formatDuration } from "./format";

/** The call going on in a conversation, kept current by "call:updated". */
export function useActiveCall(conversationId: string) {
  const { slug, callsEnabled } = useChat();
  return useQuery({
    queryKey: keys.call(conversationId),
    queryFn: async () => (await api<{ call: CallDTO | null }>(`/api/w/${slug}/conversations/${conversationId}/call`)).call,
    enabled: callsEnabled,
    staleTime: Infinity,
  });
}

function useJoin() {
  const t = useT();
  const { slug } = useChat();
  return (conversationId: string, kind: "AUDIO" | "VIDEO") =>
    useCalls
      .getState()
      .join(slug, conversationId, kind)
      .catch((e: Error) => toast.error(e.message || t("Could not join the call.")));
}

export { formatDuration };

// ───────────────────────── header buttons and banner ─────────────────────────

/** Voice and video call buttons for a conversation header. */
export function CallButtons({ c }: { c: ConversationSummaryDTO }) {
  const t = useT();
  const { callsEnabled } = useChat();
  const join = useJoin();
  const inThisCall = useCalls((s) => s.joined?.call.conversationId === c.id);
  if (!callsEnabled || c.kind === "SELF" || c.archived) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("Start voice call")}
        disabled={inThisCall}
        onClick={() => void join(c.id, "AUDIO")}
      >
        <PhoneIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("Start video call")}
        disabled={inThisCall}
        onClick={() => void join(c.id, "VIDEO")}
      >
        <VideoIcon />
      </Button>
    </>
  );
}

/** "A call is going on" strip under the header, with a Join button. */
export function ActiveCallBanner({ c }: { c: ConversationSummaryDTO }) {
  const t = useT();
  const { names } = useChat();
  const { data: call } = useActiveCall(c.id);
  const join = useJoin();
  const inThisCall = useCalls((s) => s.joined?.call.id === call?.id);
  if (!call || inThisCall) return null;
  const who = call.participantIds.map((id) => names[id] ?? t("a former member"));
  return (
    <div
      className="flex items-center gap-3 border-b bg-emerald-50 px-4 py-2 text-sm dark:bg-emerald-400/10"
      data-testid="active-call-banner"
    >
      {call.kind === "VIDEO" ? (
        <VideoIcon className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
      ) : (
        <PhoneIcon className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
      )}
      <p className="min-w-0 flex-1 truncate">
        {call.kind === "VIDEO" ? t("Video call in progress") : t("Voice call in progress")}
        {who.length ? ` · ${who.join(", ")}` : ""}
      </p>
      <Button size="sm" onClick={() => void join(c.id, call.kind)}>
        {t("Join")}
      </Button>
    </div>
  );
}

// ───────────────────────── timeline card ─────────────────────────

interface CallMeta {
  callId: string;
  kind: "AUDIO" | "VIDEO";
  joined: number;
  endedAt: string | null;
  durationSec: number | null;
}

/** The timeline entry for a call: live while it goes on, then how long it lasted or that it was missed. */
export function CallCard({ m }: { m: MessageDTO }) {
  const t = useT();
  const { myId, names } = useChat();
  const meta = m.meta as unknown as CallMeta | null;
  const { data: active } = useActiveCall(m.conversationId);
  const join = useJoin();
  const inThisCall = useCalls((s) => !!meta && s.joined?.call.id === meta.callId);
  if (!meta) return null;
  const live = !meta.endedAt && active?.id === meta.callId;
  const missed = !!meta.endedAt && meta.joined <= 1;
  const from = (m.senderId ? names[m.senderId] : undefined) ?? t("a former member");
  const Icon = missed ? PhoneMissedIcon : meta.kind === "VIDEO" ? VideoIcon : PhoneIcon;
  const title = missed
    ? m.senderId === myId
      ? t("No answer")
      : meta.kind === "VIDEO"
        ? t("Missed video call")
        : t("Missed voice call")
    : meta.kind === "VIDEO"
      ? t("Video call")
      : t("Voice call");
  return (
    <div className="px-4 py-1" data-seq={m.seq} data-message-id={m.id} data-testid="call-message">
      <div
        className={cn(
          "mx-auto flex max-w-xl items-center gap-3 rounded-md border px-3 py-2 text-sm",
          missed && "border-red-300/60 dark:border-red-400/30",
        )}
      >
        <Icon className={cn("size-4 shrink-0", missed ? "text-red-600" : "text-emerald-700 dark:text-emerald-400")} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">
            {t("Started by {name}", { name: m.senderId === myId ? t("you") : from })} · {clockTime(m.createdAt)}
            {meta.durationSec !== null && !missed ? ` · ${formatDuration(meta.durationSec)}` : ""}
            {live ? ` · ${t("In progress")}` : ""}
          </p>
        </div>
        {live && !inThisCall ? (
          <Button size="sm" variant="secondary" onClick={() => void join(m.conversationId, meta.kind)}>
            {t("Join")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// ───────────────────────── incoming call ─────────────────────────

const RING_EVERY_MS = 2_500;
const GIVE_UP_AFTER_MS = 60_000;

/** Shown while someone calls me: ring, then Accept or Decline. */
export function IncomingCall() {
  const t = useT();
  const { slug } = useChat();
  const ringing = useCalls((s) => s.ringing);
  const join = useJoin();
  const { data: list } = useConversations();

  useEffect(() => {
    if (!ringing) return;
    playSound("ring", { force: true });
    const loop = setInterval(() => playSound("ring", { force: true }), RING_EVERY_MS);
    const giveUp = setTimeout(() => useCalls.getState().setRinging(null), GIVE_UP_AFTER_MS);
    return () => {
      clearInterval(loop);
      clearTimeout(giveUp);
    };
  }, [ringing]);

  if (!ringing) return null;
  const { call, fromName } = ringing;
  const conv = list?.find((c) => c.id === call.conversationId);
  const group = conv?.kind === "GROUP";
  const decline = () => {
    useCalls.getState().setRinging(null);
    void api(`/api/w/${slug}/calls/${call.id}/decline`, { method: "POST" }).catch(() => {});
  };
  return (
    <div
      role="alertdialog"
      aria-labelledby="incoming-call-title"
      className="fixed end-4 top-4 z-50 w-80 rounded-lg border bg-background p-4 shadow-xl"
      data-testid="incoming-call"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-400">
          <PhoneIncomingIcon className="size-5 animate-pulse" aria-hidden />
        </span>
        <div className="min-w-0">
          <p id="incoming-call-title" className="truncate font-semibold">
            {fromName}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {group
              ? t("Group call · {name}", { name: conv?.name ?? "" })
              : call.kind === "VIDEO"
                ? t("Incoming video call")
                : t("Incoming voice call")}
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="destructive" className="flex-1" onClick={decline}>
          <PhoneOffIcon /> {t("Decline")}
        </Button>
        <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" onClick={() => void join(call.conversationId, call.kind)}>
          {call.kind === "VIDEO" ? <VideoIcon /> : <PhoneIcon />} {t("Accept")}
        </Button>
      </div>
    </div>
  );
}

// The call itself (full window and minimized player) lives in call-window.tsx.
export { CallWindow } from "./call-window";
