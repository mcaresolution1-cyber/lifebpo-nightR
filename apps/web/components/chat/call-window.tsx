"use client";

import "@livekit/components-styles";
import {
  CarouselLayout,
  FocusLayout,
  FocusLayoutContainer,
  GridLayout,
  isTrackReference,
  LiveKitRoom,
  MediaDeviceMenu,
  ParticipantTile,
  RoomAudioRenderer,
  type TrackReferenceOrPlaceholder,
  TrackToggle,
  useConnectionState,
  useDataChannel,
  useIsSpeaking,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTrackRefContext,
  useTracks,
  VideoTrack,
} from "@livekit/components-react";
import { ConnectionState, type Participant, Track } from "livekit-client";
import {
  ExpandIcon,
  GripHorizontalIcon,
  HandIcon,
  LayoutGridIcon,
  Maximize2Icon,
  MessageSquareIcon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  PhoneOffIcon,
  PinIcon,
  PinOffIcon,
  ShrinkIcon,
  SmileIcon,
  UserPlusIcon,
  UsersIcon,
  VideoIcon,
  VideoOffIcon,
  XIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/chat/api-client";
import { useCalls } from "@/lib/chat/calls";
import { useConversations, useMembers } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { playSound } from "@/lib/notify/sounds";
import { cn } from "@/lib/utils";
import { formatDuration } from "./format";

/** Reactions anyone in a call can send; anything else arriving on the data channel is ignored. */
export const CALL_REACTIONS = ["👍", "👏", "😂", "❤️", "🎉", "😮", "🙏", "👋"] as const;
const REACTION_TOPIC = "reaction";
const REACTION_MS = 3_500;
/** Matches HAND_ATTRIBUTE on the server. */
const HAND = "hand";

const handOf = (p: Participant) => p.attributes?.[HAND] || "";
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(i);
  }, []);
  return <span className="tabular-nums">{formatDuration(Math.max(0, Math.round((now - Date.parse(since)) / 1000)))}</span>;
}

/** The call I am in. Stays connected while I move between chats; shrinks to a small movable player. */
export function CallWindow() {
  const t = useT();
  const joined = useCalls((s) => s.joined);
  const minimized = useCalls((s) => s.minimized);
  const { data: list } = useConversations();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Closing the tab hangs up as well; the worker also notices within seconds if this never arrives.
  useEffect(() => {
    if (!joined) return;
    const url = `/api/w/${joined.slug}/calls/${joined.call.id}/leave`;
    const bye = () =>
      void fetch(url, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: "{}" });
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [joined]);

  if (!joined) return null;
  const conv = list?.find((c) => c.id === joined.call.conversationId);
  const title = conv?.name ?? t("Call");
  const leave = () => void useCalls.getState().leave();
  return (
    <LiveKitRoom
      key={joined.call.id}
      serverUrl={joined.url}
      token={joined.token}
      connect
      audio
      video={joined.call.kind === "VIDEO"}
      data-lk-theme="default"
      onDisconnected={leave}
      onError={(e) => toast.error(e.message)}
      onMediaDeviceFailure={() => toast.error(t("Could not use your microphone or camera. Check the browser's permissions."))}
      className={cn(
        "z-40 flex flex-col overflow-hidden border shadow-2xl",
        minimized ? "rounded-xl" : "inset-2 rounded-lg md:inset-4",
      )}
      // LiveKit's stylesheet makes its room container relative and full size; the window places and sizes itself.
      style={
        minimized
          ? {
              position: "fixed",
              width: 320,
              height: "auto",
              ...(pos ? { left: pos.x, top: pos.y } : { insetInlineEnd: 16, bottom: 16 }),
            }
          : { position: "fixed", width: "auto", height: "auto" }
      }
      data-testid="call-window"
      data-minimized={minimized ? "true" : "false"}
      aria-label={t("Call: {name}", { name: title })}
    >
      <RoomAudioRenderer />
      <CallRoom title={title} minimized={minimized} onLeave={leave} onMove={setPos} />
    </LiveKitRoom>
  );
}

function CallRoom({
  title,
  minimized,
  onLeave,
  onMove,
}: {
  title: string;
  minimized: boolean;
  onLeave: () => void;
  onMove: (p: { x: number; y: number }) => void;
}) {
  const t = useT();
  const router = useRouter();
  const { myId, names } = useChat();
  const joined = useCalls((s) => s.joined)!;
  const room = useRoomContext();
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const connection = useConnectionState();
  const [panel, setPanel] = useState<"people" | null>(null);
  const [layout, setLayout] = useState<"grid" | "speaker">("grid");
  const [pinned, setPinned] = useState<string | null>(null);
  const [floating, setFloating] = useState<{ key: number; emoji: string; name: string }[]>([]);
  const lastReaction = useRef(0);
  const nameOf = useCallback((p: Participant) => p.name || names[p.identity] || t("Someone"), [names, t]);
  const base = `/api/w/${joined.slug}/calls/${joined.call.id}`;

  // ── reactions ──
  const show = useCallback((emoji: string, name: string) => {
    const key = Date.now() + Math.random();
    setFloating((f) => [...f.slice(-11), { key, emoji, name }]);
    setTimeout(() => setFloating((f) => f.filter((x) => x.key !== key)), REACTION_MS);
  }, []);
  const { send } = useDataChannel(REACTION_TOPIC, (msg) => {
    const emoji = new TextDecoder().decode(msg.payload);
    if (!(CALL_REACTIONS as readonly string[]).includes(emoji) || !msg.from) return;
    show(emoji, nameOf(msg.from));
  });
  const react = (emoji: string) => {
    if (Date.now() - lastReaction.current < 400) return;
    lastReaction.current = Date.now();
    void send(new TextEncoder().encode(emoji), { reliable: true, topic: REACTION_TOPIC });
    show(emoji, t("You"));
  };

  // ── raised hands (in the order they went up) ──
  const hands = useMemo(
    () =>
      participants
        .filter((p) => handOf(p))
        .sort((a, b) => handOf(a).localeCompare(handOf(b)))
        .map((p) => p.identity),
    [participants],
  );
  const myHand = !!handOf(localParticipant);
  const seen = useRef<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(hands);
    for (const id of hands) {
      if (seen.current.has(id) || id === myId) continue;
      const p = participants.find((x) => x.identity === id);
      if (p) {
        toast(t("{name} raised their hand", { name: nameOf(p) }), { icon: "✋", id: `hand-${id}` });
        playSound("soft");
      }
    }
    seen.current = now;
  }, [hands, participants, myId, nameOf, t]);
  const setHand = useCallback(
    (raised: boolean, userId?: string) =>
      api(`${base}/hand`, { method: "POST", body: userId ? { raised, userId } : { raised } }).catch((e: Error) =>
        toast.error(e.message),
      ),
    [base],
  );

  // ── keyboard: Ctrl+D microphone, Ctrl+E camera, Ctrl+Alt+H hand ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "d" && !e.altKey) {
        e.preventDefault();
        void localParticipant.setMicrophoneEnabled(!localParticipant.isMicrophoneEnabled);
      } else if (k === "e" && !e.altKey) {
        e.preventDefault();
        void localParticipant.setCameraEnabled(!localParticipant.isCameraEnabled);
      } else if (k === "h" && e.altKey) {
        e.preventDefault();
        void setHand(!handOf(localParticipant));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [localParticipant, setHand]);

  const openChat = () => {
    useCalls.getState().setMinimized(true);
    router.push(`/w/${joined.slug}/c/${joined.call.conversationId}`);
  };
  const minimize = () => useCalls.getState().setMinimized(true);
  const expand = () => useCalls.getState().setMinimized(false);
  const fullscreen = () => {
    const el = document.querySelector<HTMLElement>('[data-testid="call-window"]');
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el?.requestFullscreen?.().catch(() => {});
  };

  const reconnecting = connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting;
  const reactionsLayer = (
    <div className="pointer-events-none absolute start-4 bottom-20 z-10 flex flex-col-reverse gap-1" aria-live="polite">
      {floating.map((r) => (
        <span key={r.key} className="call-float flex items-center gap-2 rounded-full bg-black/55 px-2.5 py-1 text-sm text-white">
          <span className="text-2xl leading-none">{r.emoji}</span>
          <span className="max-w-40 truncate">{r.name}</span>
        </span>
      ))}
    </div>
  );

  if (minimized)
    return (
      <MiniPlayer
        title={title}
        since={joined.call.startedAt}
        participants={participants}
        hands={hands}
        myHand={myHand}
        mic={isMicrophoneEnabled}
        camera={isCameraEnabled}
        onToggleHand={() => void setHand(!myHand)}
        onExpand={expand}
        onLeave={onLeave}
        onOpenChat={openChat}
        onMove={onMove}
        reactions={reactionsLayer}
      />
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#111] text-white">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-sm">
        <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
        <button type="button" className="min-w-0 truncate text-start font-medium hover:underline" onClick={openChat}>
          {title}
        </button>
        <span className="text-white/60">·</span>
        <Elapsed since={joined.call.startedAt} />
        <span className="flex items-center gap-1 text-white/70" title={t("People in the call")}>
          <UsersIcon className="size-3.5" aria-hidden /> {participants.length}
        </span>
        {hands.length ? (
          <button
            type="button"
            className="flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-amber-200"
            onClick={() => setPanel("people")}
            data-testid="hands-count"
          >
            <HandIcon className="size-3.5" aria-hidden /> {t("{n} raised", { n: hands.length })}
          </button>
        ) : null}
        <span className="ms-auto flex items-center gap-1">
          <HeaderButton
            label={layout === "grid" ? t("Speaker view") : t("Grid view")}
            onClick={() => setLayout(layout === "grid" ? "speaker" : "grid")}
          >
            {layout === "grid" ? <ExpandIcon /> : <LayoutGridIcon />}
          </HeaderButton>
          <HeaderButton label={t("Full screen")} onClick={fullscreen}>
            <Maximize2Icon />
          </HeaderButton>
          <HeaderButton label={t("Minimize call")} onClick={minimize}>
            <Minimize2Icon />
          </HeaderButton>
        </span>
      </div>
      {reconnecting ? (
        <p className="bg-amber-500/20 px-3 py-1 text-center text-xs text-amber-100" role="status">
          {t("Connection lost. Reconnecting…")}
        </p>
      ) : null}

      {/* Stage and side panel */}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <Stage layout={layout} pinned={pinned} onPin={setPinned} hands={hands} />
          {reactionsLayer}
        </div>
        {panel === "people" ? (
          <PeoplePanel
            participants={participants}
            hands={hands}
            nameOf={nameOf}
            onClose={() => setPanel(null)}
            onLowerHand={(id) => void setHand(false, id)}
            base={base}
          />
        ) : null}
      </div>

      {/* Controls */}
      <div
        className="flex flex-wrap items-center justify-center gap-2 border-t border-white/10 px-3 py-2"
        role="toolbar"
        aria-label={t("Call controls")}
      >
        <div className="lk-button-group">
          <TrackToggle
            source={Track.Source.Microphone}
            showIcon
            aria-label={isMicrophoneEnabled ? t("Mute microphone") : t("Unmute microphone")}
            title={t("Microphone (Ctrl+D)")}
          >
            {isMicrophoneEnabled ? t("Mute") : t("Unmute")}
          </TrackToggle>
          <div className="lk-button-group-menu">
            <MediaDeviceMenu kind="audioinput" aria-label={t("Choose microphone")} />
          </div>
        </div>
        <div className="lk-button-group">
          <TrackToggle
            source={Track.Source.Camera}
            showIcon
            aria-label={isCameraEnabled ? t("Turn camera off") : t("Turn camera on")}
            title={t("Camera (Ctrl+E)")}
          >
            {t("Camera")}
          </TrackToggle>
          <div className="lk-button-group-menu">
            <MediaDeviceMenu kind="videoinput" aria-label={t("Choose camera")} />
          </div>
        </div>
        <TrackToggle
          source={Track.Source.ScreenShare}
          showIcon
          captureOptions={{ audio: true, selfBrowserSurface: "exclude" }}
          aria-label={t("Share screen")}
        >
          {t("Share screen")}
        </TrackToggle>
        <button
          type="button"
          className={cn("lk-button", myHand && "!bg-amber-400 !text-black")}
          aria-pressed={myHand}
          aria-label={myHand ? t("Lower hand") : t("Raise hand")}
          title={t("Raise hand (Ctrl+Alt+H)")}
          onClick={() => void setHand(!myHand)}
        >
          <HandIcon className="size-4" aria-hidden /> {myHand ? t("Lower hand") : t("Raise hand")}
        </button>
        <ReactionPicker onPick={react} />
        <button
          type="button"
          className={cn("lk-button", panel === "people" && "!bg-white/20")}
          aria-pressed={panel === "people"}
          onClick={() => setPanel(panel === "people" ? null : "people")}
        >
          <UsersIcon className="size-4" aria-hidden /> {t("People")} ({participants.length})
        </button>
        <button type="button" className="lk-button" onClick={openChat} aria-label={t("Open the chat")}>
          <MessageSquareIcon className="size-4" aria-hidden /> {t("Chat")}
        </button>
        <button type="button" className="lk-disconnect-button" onClick={onLeave} aria-label={t("Leave call")}>
          <PhoneOffIcon className="size-4" aria-hidden /> {t("Leave")}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {room.state === ConnectionState.Connected ? t("Connected") : ""}
      </span>
    </div>
  );
}

function HeaderButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="flex size-8 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white [&_svg]:size-4"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function ReactionPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        className={cn("lk-button", open && "!bg-white/20")}
        aria-expanded={open}
        aria-label={t("Send a reaction")}
        onClick={() => setOpen(!open)}
      >
        <SmileIcon className="size-4" aria-hidden /> {t("React")}
      </button>
      {open ? (
        <div
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
          className="absolute bottom-full start-1/2 z-20 mb-2 flex -translate-x-1/2 gap-1 rounded-full border border-white/10 bg-[#222] p-1.5 shadow-xl rtl:translate-x-1/2"
          role="menu"
          aria-label={t("Reactions")}
        >
          {CALL_REACTIONS.map((e) => (
            <button
              key={e}
              type="button"
              role="menuitem"
              className="flex size-9 items-center justify-center rounded-full text-xl transition-transform hover:scale-125 hover:bg-white/10"
              aria-label={t("React with {emoji}", { emoji: e })}
              onClick={() => {
                onPick(e);
                setOpen(false);
              }}
            >
              {e}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────── stage ─────────────────────────

/**
 * Grid of camera tiles, or one large tile (a shared screen, a pinned person or whoever is speaking) with the others
 * in a strip.
 */
function Stage({
  layout,
  pinned,
  onPin,
  hands,
}: {
  layout: "grid" | "speaker";
  pinned: string | null;
  onPin: (id: string | null) => void;
  hands: string[];
}) {
  const room = useRoomContext();
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const screen = tracks.find((tr) => isTrackReference(tr) && tr.publication.source === Track.Source.ScreenShare);
  const camOf = (id: string) => tracks.find((tr) => tr.participant.identity === id && tr.source === Track.Source.Camera);
  const speaker = room.activeSpeakers.find((p) => !p.isLocal) ?? tracks.find((tr) => !tr.participant.isLocal)?.participant;
  const focus: TrackReferenceOrPlaceholder | undefined =
    screen ?? (pinned ? camOf(pinned) : undefined) ?? (layout === "speaker" && speaker ? camOf(speaker.identity) : undefined);
  const tile = <HandTile hands={hands} pinned={pinned} onPin={onPin} />;
  if (focus && tracks.length > 1) {
    const others = tracks.filter((tr) => tr !== focus);
    return (
      <FocusLayoutContainer className="min-h-0 flex-1">
        <CarouselLayout tracks={others}>{tile}</CarouselLayout>
        <FocusLayout trackRef={focus} />
      </FocusLayoutContainer>
    );
  }
  return (
    <GridLayout tracks={tracks} className="min-h-0 flex-1">
      {tile}
    </GridLayout>
  );
}

/** A participant tile with a raised-hand badge (and its place in the queue) and a pin button. */
function HandTile({ hands, pinned, onPin }: { hands: string[]; pinned: string | null; onPin: (id: string | null) => void }) {
  const t = useT();
  const tr = useTrackRefContext();
  const id = tr.participant.identity;
  const place = hands.indexOf(id);
  const isPinned = pinned === id;
  return (
    <div className="group relative h-full w-full" data-testid="call-tile" data-hand={place >= 0 ? "true" : "false"}>
      <ParticipantTile trackRef={tr} className="h-full w-full" />
      {place >= 0 ? (
        <span
          className="pointer-events-none absolute start-2 top-2 flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-xs font-semibold text-black shadow"
          aria-label={t("Hand raised")}
        >
          <HandIcon className="size-3.5" aria-hidden /> {place + 1}
        </span>
      ) : null}
      {tr.source === Track.Source.Camera ? (
        <button
          type="button"
          className={cn(
            "absolute end-2 top-2 flex size-7 items-center justify-center rounded-md bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100",
            isPinned && "opacity-100",
          )}
          aria-label={isPinned ? t("Unpin") : t("Pin")}
          title={isPinned ? t("Unpin") : t("Pin")}
          onClick={() => onPin(isPinned ? null : id)}
        >
          {isPinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
        </button>
      ) : null}
    </div>
  );
}

// ───────────────────────── people panel ─────────────────────────

function PeoplePanel({
  participants,
  hands,
  nameOf,
  onClose,
  onLowerHand,
  base,
}: {
  participants: Participant[];
  hands: string[];
  nameOf: (p: Participant) => string;
  onClose: () => void;
  onLowerHand: (id: string) => void;
  base: string;
}) {
  const t = useT();
  const { myId } = useChat();
  const joined = useCalls((s) => s.joined)!;
  const host = joined.host;
  const { data: members } = useMembers(joined.call.conversationId);
  const [filter, setFilter] = useState("");
  const inCall = new Set(participants.map((p) => p.identity));
  const invitable = (members ?? [])
    .filter((m) => !inCall.has(m.userId) && m.userId !== myId)
    .filter((m) => !filter || m.name.toLowerCase().includes(filter.toLowerCase()));
  // Raised hands first, in the order they went up; then everyone else by name.
  const ordered = [...participants].sort((a, b) => {
    const ha = hands.indexOf(a.identity);
    const hb = hands.indexOf(b.identity);
    if (ha >= 0 || hb >= 0) return (ha < 0 ? 1e9 : ha) - (hb < 0 ? 1e9 : hb);
    return nameOf(a).localeCompare(nameOf(b));
  });
  const call = (path: string, body: unknown, done?: string) =>
    api(`${base}/${path}`, { method: "POST", body })
      .then(() => done && toast.success(done))
      .catch((e: Error) => toast.error(e.message));

  return (
    <aside
      className="flex w-80 max-w-[85vw] shrink-0 flex-col border-s border-white/10 bg-[#181818] text-sm"
      aria-label={t("People")}
      data-testid="people-panel"
    >
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <p className="font-semibold">{t("In the call ({n})", { n: participants.length })}</p>
        <button type="button" className="ms-auto rounded p-1 hover:bg-white/10" aria-label={t("Close")} onClick={onClose}>
          <XIcon className="size-4" />
        </button>
      </div>
      {host && (hands.length > 0 || participants.length > 1) ? (
        <div className="flex flex-wrap gap-2 border-b border-white/10 px-3 py-2">
          {hands.length ? (
            <button
              type="button"
              className="lk-button !py-1 !text-xs"
              onClick={() => void call("lower-hands", {}, t("Hands lowered"))}
            >
              <HandIcon className="size-3.5" aria-hidden /> {t("Lower all hands")}
            </button>
          ) : null}
          {participants.length > 1 ? (
            <button
              type="button"
              className="lk-button !py-1 !text-xs"
              onClick={() => void call("mute", { userId: "all" }, t("Everyone else is muted"))}
            >
              <MicOffIcon className="size-3.5" aria-hidden /> {t("Mute everyone")}
            </button>
          ) : null}
        </div>
      ) : null}
      <ul className="min-h-0 flex-1 overflow-y-auto px-1 py-1">
        {ordered.map((p) => (
          <PersonRow
            key={p.identity}
            p={p}
            name={nameOf(p)}
            me={p.identity === myId}
            isHost={p.identity === joined.call.startedById}
            handPlace={hands.indexOf(p.identity)}
            canManage={host && p.identity !== myId}
            onLowerHand={() => onLowerHand(p.identity)}
            onMute={() => void call("mute", { userId: p.identity }, t("{name} is muted", { name: nameOf(p) }))}
          />
        ))}
      </ul>
      {members && (invitable.length || filter) ? (
        <div className="max-h-[40%] border-t border-white/10 px-3 py-2">
          <p className="mb-1.5 text-xs font-semibold tracking-wide text-white/60 uppercase">{t("Invite to the call")}</p>
          {(members?.length ?? 0) > 8 ? (
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("Search people")}
              aria-label={t("Search people")}
              className="mb-2 w-full rounded-md border border-white/15 bg-black/30 px-2 py-1 text-sm"
            />
          ) : null}
          <ul className="grid max-h-48 gap-1 overflow-y-auto">
            {invitable.slice(0, 50).map((m) => (
              <li key={m.userId} className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-white/10 text-xs">
                  {initials(m.name)}
                </span>
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <button
                  type="button"
                  className="lk-button !px-2 !py-1 !text-xs"
                  onClick={() => void call("invite", { userIds: [m.userId] }, t("Calling {name}…", { name: m.name }))}
                >
                  <UserPlusIcon className="size-3.5" aria-hidden /> {t("Ring")}
                </button>
              </li>
            ))}
            {!invitable.length ? <li className="text-xs text-white/50">{t("No one else matches.")}</li> : null}
          </ul>
        </div>
      ) : null}
    </aside>
  );
}

function PersonRow({
  p,
  name,
  me,
  isHost,
  handPlace,
  canManage,
  onLowerHand,
  onMute,
}: {
  p: Participant;
  name: string;
  me: boolean;
  isHost: boolean;
  handPlace: number;
  canManage: boolean;
  onLowerHand: () => void;
  onMute: () => void;
}) {
  const t = useT();
  const speaking = useIsSpeaking(p);
  const micOn = p.isMicrophoneEnabled;
  return (
    <li className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/5" data-testid="person-row">
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold",
          speaking && "ring-2 ring-emerald-400",
        )}
      >
        {initials(name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {name}
          {me ? <span className="text-white/50"> ({t("you")})</span> : null}
        </span>
        {isHost ? <span className="text-xs text-white/50">{t("Host")}</span> : null}
      </span>
      {handPlace >= 0 ? (
        <span
          className="flex items-center gap-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-xs font-semibold text-black"
          title={t("Hand raised")}
        >
          <HandIcon className="size-3" aria-hidden /> {handPlace + 1}
        </span>
      ) : null}
      {micOn ? (
        <MicIcon className="size-4 text-white/70" aria-label={t("Microphone on")} />
      ) : (
        <MicOffIcon className="size-4 text-red-400" aria-label={t("Muted")} />
      )}
      {p.isCameraEnabled ? (
        <VideoIcon className="size-4 text-white/70" aria-label={t("Camera on")} />
      ) : (
        <VideoOffIcon className="size-4 text-white/40" aria-label={t("Camera off")} />
      )}
      {canManage && handPlace >= 0 ? (
        <RowAction label={t("Lower {name}'s hand", { name })} onClick={onLowerHand}>
          <HandIcon className="size-3.5" />
          <XIcon className="-ms-1 size-2.5" />
        </RowAction>
      ) : null}
      {canManage && micOn ? (
        <RowAction label={t("Mute {name}", { name })} onClick={onMute}>
          <MicOffIcon className="size-3.5" />
        </RowAction>
      ) : null}
    </li>
  );
}

function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="flex h-7 items-center rounded-md px-1.5 text-white/80 hover:bg-white/10 hover:text-white"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

// ───────────────────────── minimized player ─────────────────────────

function MiniPlayer({
  title,
  since,
  participants,
  hands,
  myHand,
  mic,
  camera,
  onToggleHand,
  onExpand,
  onLeave,
  onOpenChat,
  onMove,
  reactions,
}: {
  title: string;
  since: string;
  participants: Participant[];
  hands: string[];
  myHand: boolean;
  mic: boolean;
  camera: boolean;
  onToggleHand: () => void;
  onExpand: () => void;
  onLeave: () => void;
  onOpenChat: () => void;
  onMove: (p: { x: number; y: number }) => void;
  reactions: ReactNode;
}) {
  const t = useT();
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const tracks = useTracks(
    [
      { source: Track.Source.ScreenShare, withPlaceholder: false },
      { source: Track.Source.Camera, withPlaceholder: true },
    ],
    { onlySubscribed: true },
  );
  // A shared screen first, then whoever is speaking, then anyone else.
  const speaker = room.activeSpeakers.find((p) => !p.isLocal);
  const focus =
    tracks.find((tr) => isTrackReference(tr) && tr.source === Track.Source.ScreenShare) ??
    (speaker ? tracks.find((tr) => tr.participant.identity === speaker.identity) : undefined) ??
    tracks.find((tr) => !tr.participant.isLocal) ??
    tracks[0];
  const video = focus && isTrackReference(focus) && !focus.publication.isMuted ? focus : null;
  const who = focus?.participant;
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const box = (e.currentTarget.closest('[data-testid="call-window"]') as HTMLElement).getBoundingClientRect();
    drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const el = e.currentTarget.closest('[data-testid="call-window"]') as HTMLElement;
    const x = Math.min(Math.max(8, e.clientX - drag.current.dx), window.innerWidth - el.offsetWidth - 8);
    const y = Math.min(Math.max(8, e.clientY - drag.current.dy), window.innerHeight - el.offsetHeight - 8);
    onMove({ x, y });
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  return (
    <div className="flex flex-col bg-[#111] text-white" data-testid="mini-player">
      <div
        className="flex cursor-grab touch-none items-center gap-2 px-3 py-2 text-sm active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        title={t("Drag to move")}
      >
        <GripHorizontalIcon className="size-4 shrink-0 text-white/40" aria-hidden />
        <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
        <button type="button" className="min-w-0 flex-1 truncate text-start font-medium hover:underline" onClick={onOpenChat}>
          {title}
        </button>
        <Elapsed since={since} />
        <HeaderButton label={t("Expand call")} onClick={onExpand}>
          <ShrinkIcon className="rotate-180" />
        </HeaderButton>
      </div>
      <button
        type="button"
        className="relative mx-2 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-black"
        onClick={onExpand}
        aria-label={t("Expand call")}
      >
        {video ? (
          <VideoTrack trackRef={video} className="size-full object-cover" />
        ) : (
          <span className="flex size-16 items-center justify-center rounded-full bg-white/10 text-xl font-semibold">
            {initials(who?.name || "")}
          </span>
        )}
        <span className="absolute start-2 bottom-2 max-w-[70%] truncate rounded bg-black/60 px-1.5 py-0.5 text-xs">
          {who?.isLocal ? t("You") : who?.name}
        </span>
        <span className="absolute end-2 bottom-2 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-xs">
          <UsersIcon className="size-3" aria-hidden /> {participants.length}
          {hands.length ? (
            <>
              <HandIcon className="ms-1 size-3 text-amber-300" aria-hidden /> {hands.length}
            </>
          ) : null}
        </span>
        {reactions}
      </button>
      <div className="flex items-center justify-center gap-1.5 px-2 py-2">
        <MiniButton
          label={mic ? t("Mute microphone") : t("Unmute microphone")}
          active={!mic}
          onClick={() => void localParticipant.setMicrophoneEnabled(!mic)}
        >
          {mic ? <MicIcon /> : <MicOffIcon />}
        </MiniButton>
        <MiniButton
          label={camera ? t("Turn camera off") : t("Turn camera on")}
          active={!camera}
          onClick={() => void localParticipant.setCameraEnabled(!camera)}
        >
          {camera ? <VideoIcon /> : <VideoOffIcon />}
        </MiniButton>
        <MiniButton label={myHand ? t("Lower hand") : t("Raise hand")} active={myHand} amber onClick={onToggleHand}>
          <HandIcon />
        </MiniButton>
        <MiniButton label={t("Expand call")} onClick={onExpand}>
          <Maximize2Icon />
        </MiniButton>
        <button
          type="button"
          className="flex h-9 items-center gap-1 rounded-full bg-red-600 px-3 text-sm font-medium hover:bg-red-700 [&_svg]:size-4"
          aria-label={t("Leave call")}
          onClick={onLeave}
        >
          <PhoneOffIcon />
        </button>
      </div>
    </div>
  );
}

function MiniButton({
  label,
  active,
  amber,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  amber?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex size-9 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 [&_svg]:size-4",
        active && (amber ? "bg-amber-400 text-black hover:bg-amber-300" : "bg-red-500/80 hover:bg-red-500"),
      )}
    >
      {children}
    </button>
  );
}
