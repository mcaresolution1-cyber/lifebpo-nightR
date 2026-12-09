"use client";

import type { ConversationSummaryDTO, MessageDTO } from "@teamhub/core/realtime-types";
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { DownloadIcon, HashIcon, LockIcon, PinIcon, SearchIcon, StarIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { ShellMember } from "@/components/shell/types";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useConversations, useFavorites, useMessageActions } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { fileUrl, isOpenable, isPreviewableImage } from "@/lib/chat/uploads";
import { cn } from "@/lib/utils";
import { FileTypeIcon, ScanBadge } from "./attachments";
import { fileSize, shortTime } from "./format";
import { messageHref } from "./links";

const HL_START = "\u0002";
const HL_END = "\u0003";

/** Renders a search snippet; only the server's marker characters become highlights (never HTML). */
export function Snippet({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let rest = text;
  let i = 0;
  while (rest.length) {
    const s = rest.indexOf(HL_START);
    if (s === -1) {
      parts.push(rest);
      break;
    }
    const e = rest.indexOf(HL_END, s + 1);
    if (s > 0) parts.push(rest.slice(0, s));
    const end = e === -1 ? rest.length : e;
    parts.push(
      <mark key={i++} className="rounded-sm bg-amber-200/80 px-0.5 text-inherit dark:bg-amber-400/30">
        {rest.slice(s + 1, end)}
      </mark>,
    );
    rest = rest.slice(end + 1);
  }
  return <>{parts}</>;
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function useConversationName() {
  const { data: conversations = [] } = useConversations();
  const byId = useMemo(() => new Map(conversations.map((c) => [c.id, c])), [conversations]);
  return (c: { id: string; kind: string; name: string | null }) =>
    byId.get(c.id)?.name ?? (c.kind === "CHANNEL" ? (c.name ?? "channel") : (c.name ?? "Direct message"));
}

export function PanelFrame({
  title,
  onClose,
  children,
  wide,
  testId,
  actions,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Kanban boards and the note editor need more room. */
  wide?: boolean;
  /** Stable test id (titles are translated). */
  testId?: string;
  actions?: ReactNode;
}) {
  return (
    <aside
      aria-label={title}
      className={cn(
        // Full screen on phones; beside the tools rail on tablets; part of the layout on wide screens.
        "fixed inset-y-0 end-0 z-40 flex w-full flex-col border-s bg-background md:end-12 md:z-30 md:shadow-lg lg:static lg:shadow-none",
        wide ? "md:w-[min(48rem,calc(100vw-3rem))]" : "md:w-[min(24rem,calc(100vw-3rem))]",
      )}
      data-testid={`panel-${testId ?? title.toLowerCase()}`}
    >
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
        <div className="flex items-center gap-0.5">
          {actions}
          <Button variant="ghost" size="icon-sm" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">{children}</div>
    </aside>
  );
}

function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { id: T; label: string }[];
}) {
  return (
    <div role="tablist" className="flex gap-1 rounded-md bg-muted p-0.5">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "flex-1 rounded px-2 py-1 text-xs font-medium text-muted-foreground",
            value === t.id && "bg-background text-foreground shadow-xs",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

function MessageResult({
  m,
  conversation,
  snippet,
  onOpen,
  extra,
}: {
  m: MessageDTO;
  conversation: { id: string; kind: string; name: string | null };
  snippet?: string;
  onOpen: () => void;
  extra?: ReactNode;
}) {
  const { names } = useChat();
  const convName = useConversationName()(conversation);
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full rounded-md p-2 text-start hover:bg-accent"
        data-testid="search-hit"
      >
        <p className="flex items-baseline gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{m.senderId ? (names[m.senderId] ?? "Former member") : "TeamHub"}</span>
          <span className="truncate">{conversation.kind === "CHANNEL" ? `#${convName}` : convName}</span>
          {m.parentId ? <span>· in thread</span> : null}
          <span className="ms-auto shrink-0">{shortTime(m.createdAt)}</span>
        </p>
        <p className="mt-0.5 line-clamp-3 text-sm break-words">
          {snippet ? <Snippet text={snippet} /> : m.body || (m.attachments.length ? `📎 ${m.attachments[0]!.name}` : "")}
        </p>
      </button>
      {extra}
    </li>
  );
}

// ── Search ────────────────────────────────────────────────────
type SearchTab = "messages" | "people" | "channels" | "files";

interface SearchPage {
  hits: { message: MessageDTO; snippet: string; conversation: { id: string; kind: string; name: string | null } }[];
  hasMore: boolean;
}

export function SearchPanel({
  members,
  currentConversationId,
  onClose,
}: {
  members: ShellMember[];
  currentConversationId: string | null;
  onClose: () => void;
}) {
  const { slug } = useChat();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: conversations = [] } = useConversations();
  const [tab, setTab] = useState<SearchTab>("messages");
  const [text, setText] = useState("");
  const [conversation, setConversation] = useState(currentConversationId ?? "");
  const [sender, setSender] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const q = useDebounced(text.trim(), 250);
  const base = `/api/w/${slug}/search`;

  const messageParams = { q, conversation, sender, from, to };
  const messages = useInfiniteQuery({
    queryKey: keys.search(slug, { type: "messages", ...messageParams }),
    queryFn: ({ pageParam }) =>
      api<SearchPage>(`${base}?${new URLSearchParams({ type: "messages", ...messageParams, offset: String(pageParam) })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.reduce((n, p) => n + p.hits.length, 0) : undefined),
    enabled: tab === "messages" && q.length > 0,
    placeholderData: keepPreviousData,
  });
  const other = useQuery({
    queryKey: keys.search(slug, { type: tab, q }),
    queryFn: () => api<unknown>(`${base}?${new URLSearchParams({ type: tab, q })}`),
    enabled: tab !== "messages" && q.length > 0,
  });

  const open = (m: MessageDTO) => router.push(messageHref(slug, m));

  async function startDm(userId: string) {
    try {
      const conv = await api<ConversationSummaryDTO>(`/api/w/${slug}/conversations`, {
        method: "POST",
        body: { type: "direct", userIds: [userId] },
      });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      router.push(`/w/${slug}/c/${conv.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open the chat.");
    }
  }

  async function openChannel(c: { id: string; joined: boolean }) {
    try {
      if (!c.joined) {
        await api(`/api/w/${slug}/conversations/${c.id}/actions`, { method: "POST", body: { action: "join" } });
        await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      }
      router.push(`/w/${slug}/c/${c.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open the channel.");
    }
  }

  const hits = messages.data?.pages.flatMap((p) => p.hits) ?? [];

  return (
    <PanelFrame title="Search" onClose={onClose}>
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 start-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search messages, files, people, channels"
          aria-label="Search"
          className="ps-8"
        />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "messages", label: "Messages" },
          { id: "files", label: "Files" },
          { id: "people", label: "People" },
          { id: "channels", label: "Channels" },
        ]}
      />
      {tab === "messages" ? (
        <div className="grid grid-cols-2 gap-2">
          <NativeSelect
            aria-label="In conversation"
            value={conversation}
            onChange={(e) => setConversation(e.target.value)}
            className="col-span-2"
          >
            <option value="">All conversations</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.kind === "CHANNEL" ? `#${c.name}` : c.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="From person"
            value={sender}
            onChange={(e) => setSender(e.target.value)}
            className="col-span-2"
          >
            <option value="">Anyone</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
          <label className="grid gap-1 text-xs text-muted-foreground">
            From date
            <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            To date
            <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      ) : null}
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {!q ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">Type to search.</p>
        ) : tab === "messages" ? (
          messages.isLoading ? (
            <p className="px-2 text-sm text-muted-foreground">Searching…</p>
          ) : messages.isError ? (
            <p className="px-2 text-sm text-destructive">{messages.error.message}</p>
          ) : hits.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No messages found.</p>
          ) : (
            <>
              <ul className="grid gap-0.5">
                {hits.map((h) => (
                  <MessageResult
                    key={h.message.id}
                    m={h.message}
                    conversation={h.conversation}
                    snippet={h.snippet}
                    onOpen={() => open(h.message)}
                  />
                ))}
              </ul>
              {messages.hasNextPage ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-2 w-full"
                  disabled={messages.isFetchingNextPage}
                  onClick={() => messages.fetchNextPage()}
                >
                  {messages.isFetchingNextPage ? "Loading…" : "Show more"}
                </Button>
              ) : null}
            </>
          )
        ) : other.isLoading ? (
          <p className="px-2 text-sm text-muted-foreground">Searching…</p>
        ) : other.isError ? (
          <p className="px-2 text-sm text-destructive">{other.error.message}</p>
        ) : tab === "people" ? (
          <ResultList
            items={(other.data as { id: string; name: string; email: string; image: string | null }[] | undefined) ?? []}
            empty="No people found."
            render={(p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => startDm(p.id)}
                className="flex w-full items-center gap-3 rounded-md p-2 text-start hover:bg-accent"
              >
                <UserAvatar name={p.name} image={p.image} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.email}</span>
                </span>
              </button>
            )}
          />
        ) : tab === "channels" ? (
          <ResultList
            items={
              (other.data as
                | { id: string; name: string; purpose: string | null; visibility: string; memberCount: number; joined: boolean }[]
                | undefined) ?? []
            }
            empty="No channels found."
            render={(c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => openChannel(c)}
                className="flex w-full items-center gap-3 rounded-md p-2 text-start hover:bg-accent"
              >
                {c.visibility === "PRIVATE" ? (
                  <LockIcon className="size-4 text-muted-foreground" />
                ) : (
                  <HashIcon className="size-4 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{c.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {c.memberCount} members{c.purpose ? ` · ${c.purpose}` : ""}
                  </span>
                </span>
                {c.joined ? null : <span className="text-xs font-medium text-primary">Join</span>}
              </button>
            )}
          />
        ) : (
          <FileResults items={(other.data as FilesPage | undefined)?.items ?? []} />
        )}
      </div>
    </PanelFrame>
  );
}

function ResultList<T>({ items, empty, render }: { items: T[]; empty: string; render: (item: T) => ReactNode }) {
  if (!items.length) return <p className="px-2 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-0.5">
      {items.map((it, i) => (
        <li key={i}>{render(it)}</li>
      ))}
    </ul>
  );
}

// ── Files ─────────────────────────────────────────────────────
interface FileItem {
  attachment: import("@teamhub/core/realtime-types").AttachmentDTO;
  messageId: string;
  senderId: string | null;
  conversation: { id: string; kind: string; name: string | null };
  pinned: boolean;
}
interface FilesPage {
  items: FileItem[];
  nextCursor: string | null;
}

function FileResults({ items }: { items: FileItem[] }) {
  const { slug, names } = useChat();
  const router = useRouter();
  const convName = useConversationName();
  if (!items.length) return <p className="px-2 py-6 text-center text-sm text-muted-foreground">No files found.</p>;
  return (
    <ul className="grid gap-0.5">
      {items.map((f) => {
        const a = f.attachment;
        return (
          <li key={a.id} className="flex items-center gap-3 rounded-md p-2 hover:bg-accent" data-testid="file-row">
            {isPreviewableImage(a) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={fileUrl(slug, a.id, { thumb: a.hasThumb })}
                alt=""
                className="size-10 shrink-0 rounded object-cover"
                loading="lazy"
              />
            ) : (
              <FileTypeIcon mime={a.mime} className="size-10 shrink-0 p-1.5 text-muted-foreground" />
            )}
            <button
              type="button"
              className="min-w-0 flex-1 text-start"
              onClick={() =>
                router.push(messageHref(slug, { id: f.messageId, conversationId: f.conversation.id, parentId: null }))
              }
              title="Show in conversation"
            >
              <span className="flex items-center gap-1 truncate text-sm font-medium">
                {f.pinned ? <PinIcon className="size-3 shrink-0 text-amber-600" aria-label="Pinned" /> : null}
                <span className="truncate">{a.name}</span>
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {fileSize(a.size)} · {f.senderId ? (names[f.senderId] ?? "Former member") : "TeamHub"} ·{" "}
                {f.conversation.kind === "CHANNEL" ? "#" : ""}
                {convName(f.conversation)} · {shortTime(a.createdAt)}
              </span>
              <ScanBadge a={a} />
            </button>
            {isOpenable(a) ? (
              <a
                href={fileUrl(slug, a.id, { download: true })}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-background hover:text-foreground"
                aria-label={`Download ${a.name}`}
              >
                <DownloadIcon className="size-4" />
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function FilesPanel({ currentConversationId, onClose }: { currentConversationId: string | null; onClose: () => void }) {
  const { slug } = useChat();
  const [tab, setTab] = useState<"shared" | "pinned">("shared");
  const [scope, setScope] = useState<"here" | "all">(currentConversationId ? "here" : "all");
  const [kind, setKind] = useState("all");
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const conversation = scope === "here" && currentConversationId ? currentConversationId : "";
  const params = { conversation, kind, q, pinned: tab === "pinned" ? "1" : "" };
  const files = useInfiniteQuery({
    queryKey: keys.files(slug, params),
    queryFn: ({ pageParam }) =>
      api<FilesPage>(`/api/w/${slug}/files?${new URLSearchParams({ ...params, ...(pageParam ? { before: pageParam } : {}) })}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const items = files.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <PanelFrame title="Files" onClose={onClose}>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "shared", label: "Shared" },
          { id: "pinned", label: "Pinned" },
        ]}
      />
      <div className="grid grid-cols-2 gap-2">
        <NativeSelect
          aria-label="Where"
          value={scope}
          onChange={(e) => setScope(e.target.value as "here" | "all")}
          disabled={!currentConversationId}
        >
          <option value="here">This conversation</option>
          <option value="all">All conversations</option>
        </NativeSelect>
        <NativeSelect aria-label="File type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="all">All types</option>
          <option value="images">Images</option>
          <option value="documents">Documents</option>
          <option value="media">Audio and video</option>
          <option value="other">Other</option>
        </NativeSelect>
        <Input
          type="search"
          className="col-span-2"
          placeholder="Filter by file name"
          aria-label="Filter by file name"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {files.isLoading ? (
          <p className="px-2 text-sm text-muted-foreground">Loading…</p>
        ) : files.isError ? (
          <p className="px-2 text-sm text-destructive">{files.error.message}</p>
        ) : (
          <>
            <FileResults items={items} />
            {files.hasNextPage ? (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full"
                disabled={files.isFetchingNextPage}
                onClick={() => files.fetchNextPage()}
              >
                {files.isFetchingNextPage ? "Loading…" : "Show more"}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </PanelFrame>
  );
}

// ── Favorites ────────────────────────────────────────────────
export function FavoritesPanel({ onClose }: { onClose: () => void }) {
  const { slug } = useChat();
  const router = useRouter();
  const { data, isLoading, isError } = useFavorites();
  const { favorite } = useMessageActions();
  return (
    <PanelFrame title="Favorites" onClose={onClose}>
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <p className="px-2 text-sm text-muted-foreground">Loading…</p>
        ) : isError ? (
          <p className="px-2 text-sm text-destructive">Could not load favorites.</p>
        ) : !data?.length ? (
          <div className="px-2 py-8 text-center text-sm text-muted-foreground">
            <StarIcon className="mx-auto mb-2 size-6" aria-hidden />
            Messages you add to favorites show up here.
          </div>
        ) : (
          <ul className="grid gap-0.5">
            {data.map((f) => (
              <MessageResult
                key={f.message.id}
                m={f.message}
                conversation={f.conversation}
                onOpen={() => router.push(messageHref(slug, f.message))}
                extra={
                  <button
                    type="button"
                    aria-label="Remove from favorites"
                    title="Remove from favorites"
                    className="absolute top-2 end-2 hidden rounded bg-background p-1 text-muted-foreground shadow-xs group-hover:block hover:text-foreground"
                    onClick={() => favorite.mutate({ id: f.message.id, on: false }, { onError: (e) => toast.error(e.message) })}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                }
              />
            ))}
          </ul>
        )}
      </div>
    </PanelFrame>
  );
}
