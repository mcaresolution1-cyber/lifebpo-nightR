"use client";

import type { NoteSummaryDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Collaboration from "@tiptap/extension-collaboration";
import { Placeholder } from "@tiptap/extensions";
import { type Editor, EditorContent, type JSONContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  ArrowLeftIcon,
  BoldIcon,
  CodeSquareIcon,
  FileTextIcon,
  Heading1Icon,
  Heading2Icon,
  HistoryIcon,
  ItalicIcon,
  ListIcon,
  ListOrderedIcon,
  PlusIcon,
  QuoteIcon,
  SaveIcon,
  StrikethroughIcon,
  Trash2Icon,
  UnderlineIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import * as Y from "yjs";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/chat/api-client";
import { useConversationSummary } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { shortTime } from "./format";
import { PanelFrame } from "./side-panels";

interface VersionDTO {
  id: string;
  title: string;
  authorId: string | null;
  createdAt: string;
}

const REMOTE = "remote";
const SEND_DELAY_MS = 250;
const ACK_TIMEOUT_MS = 10_000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const noteExtensions = (placeholder: string, collaborative = false) => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    // Collaboration brings its own undo history (only my own changes are undone).
    ...(collaborative ? { undoRedo: false as const } : {}),
    link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["http", "https", "mailto"] },
  }),
  Placeholder.configure({ placeholder }),
];

/**
 * Keeps a Yjs document in step with the server: local edits are batched and sent over the socket (kept
 * until acknowledged, so nothing is lost across reconnects); edits from others are applied as they arrive.
 */
function useNoteSync(noteId: string, doc: Y.Doc) {
  const { socket } = useChat();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [editors, setEditors] = useState<string[]>([]);
  const [unsaved, setUnsaved] = useState(false);

  useEffect(() => {
    if (!socket) return;
    let pending: Uint8Array[] = [];
    let inflight = false;
    let opened = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      clearTimeout(timer);
      if (!opened || inflight || !pending.length || !socket.connected) return;
      const update = Y.mergeUpdates(pending);
      pending = [];
      inflight = true;
      socket.timeout(ACK_TIMEOUT_MS).emit("note:update", { noteId, update: toBase64(update) }, (err, res) => {
        inflight = false;
        if (err || !res.ok) {
          pending.unshift(update); // keep it: resent after reconnecting
          if (res && !res.ok) toast.error(res.error);
          setUnsaved(true);
          return;
        }
        setUnsaved(pending.length > 0);
        if (pending.length) flush();
      });
    };
    const onLocal = (u: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      pending.push(u);
      setUnsaved(true);
      clearTimeout(timer);
      timer = setTimeout(flush, SEND_DELAY_MS);
    };
    const open = () => {
      opened = false;
      socket.timeout(ACK_TIMEOUT_MS).emit("note:open", { noteId }, (err, res) => {
        if (err || !res.ok) {
          setState("error");
          if (res && !res.ok) toast.error(res.error);
          return;
        }
        Y.applyUpdate(doc, fromBase64(res.data.state), REMOTE);
        opened = true;
        setState("ready");
        flush();
      });
    };
    const onRemote = (p: { noteId: string; update: string }) => {
      if (p.noteId === noteId) Y.applyUpdate(doc, fromBase64(p.update), REMOTE);
    };
    const onEditors = (p: { noteId: string; userIds: string[] }) => {
      if (p.noteId === noteId) setEditors(p.userIds);
    };

    doc.on("update", onLocal);
    socket.on("note:update", onRemote);
    socket.on("note:editors", onEditors);
    socket.on("ready", open); // (re)connected: the server forgot this socket's open notes
    if (socket.connected) open();
    return () => {
      flush();
      doc.off("update", onLocal);
      socket.off("note:update", onRemote);
      socket.off("note:editors", onEditors);
      socket.off("ready", open);
      socket.emit("note:close", { noteId });
    };
  }, [socket, noteId, doc]);

  return { state, editors, unsaved };
}

function ToolbarButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground",
        active && "bg-accent text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function NoteToolbar({ editor }: { editor: Editor }) {
  const t = useT();
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      code: e.isActive("codeBlock"),
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <div role="toolbar" aria-label={t("Formatting")} className="flex flex-wrap items-center gap-0.5 border-b pb-1.5">
      <ToolbarButton label={t("Heading")} active={s.h1} onClick={() => c().toggleHeading({ level: 1 }).run()}>
        <Heading1Icon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Subheading")} active={s.h2} onClick={() => c().toggleHeading({ level: 2 }).run()}>
        <Heading2Icon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Bold")} active={s.bold} onClick={() => c().toggleBold().run()}>
        <BoldIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Italic")} active={s.italic} onClick={() => c().toggleItalic().run()}>
        <ItalicIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Underline")} active={s.underline} onClick={() => c().toggleUnderline().run()}>
        <UnderlineIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Strikethrough")} active={s.strike} onClick={() => c().toggleStrike().run()}>
        <StrikethroughIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Bulleted list")} active={s.bullet} onClick={() => c().toggleBulletList().run()}>
        <ListIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Numbered list")} active={s.ordered} onClick={() => c().toggleOrderedList().run()}>
        <ListOrderedIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Quote")} active={s.quote} onClick={() => c().toggleBlockquote().run()}>
        <QuoteIcon className="size-4" />
      </ToolbarButton>
      <ToolbarButton label={t("Code snippet")} active={s.code} onClick={() => c().toggleCodeBlock().run()}>
        <CodeSquareIcon className="size-4" />
      </ToolbarButton>
    </div>
  );
}

function VersionPreview({ content, onRestore, onClose }: { content: JSONContent; onRestore: () => void; onClose: () => void }) {
  const t = useT();
  const editor = useEditor({
    extensions: noteExtensions(""),
    content,
    editable: false,
    immediatelyRender: false,
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          <ArrowLeftIcon /> {t("Back to versions")}
        </Button>
        <Button size="sm" className="ms-auto" onClick={onRestore}>
          {t("Restore this version")}
        </Button>
      </div>
      <div className="note-editor min-h-0 flex-1 overflow-y-auto rounded-md border bg-muted/30 p-3">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function NoteEditorView({ note, onBack }: { note: NoteSummaryDTO; onBack: () => void }) {
  const t = useT();
  const { slug, names, myId } = useChat();
  const qc = useQueryClient();
  const [doc] = useState(() => new Y.Doc());
  const { state, editors, unsaved } = useNoteSync(note.id, doc);
  const [title, setTitle] = useState(note.title);
  const [view, setView] = useState<"edit" | "history">("edit");
  const [preview, setPreview] = useState<{ id: string; content: JSONContent } | null>(null);
  const editor = useEditor(
    {
      extensions: [
        ...noteExtensions(t("Start writing… Everyone in this conversation can edit."), true),
        Collaboration.configure({ document: doc }),
      ],
      immediatelyRender: false,
      editorProps: { attributes: { "aria-label": t("Note text"), role: "textbox", "aria-multiline": "true" } },
    },
    [doc],
  );
  useEffect(() => () => doc.destroy(), [doc]);

  const rename = useMutation({
    mutationFn: (value: string) =>
      api<NoteSummaryDTO>(`/api/w/${slug}/notes/${note.id}`, { method: "PATCH", body: { title: value } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.notes(note.conversationId) }),
    onError: (e) => {
      toast.error(e.message);
      setTitle(note.title);
    },
  });
  const versions = useQuery({
    queryKey: keys.noteVersions(note.id),
    queryFn: () => api<VersionDTO[]>(`/api/w/${slug}/notes/${note.id}/versions`),
    enabled: view === "history",
  });
  const saveVersion = useMutation({
    mutationFn: () => api<VersionDTO>(`/api/w/${slug}/notes/${note.id}/versions`, { method: "POST" }),
    onSuccess: () => {
      toast.success(t("Version saved"));
      void qc.invalidateQueries({ queryKey: keys.noteVersions(note.id) });
    },
    onError: (e) => toast.error(e.message),
  });
  const lastTitle = useRef(note.title);

  async function openVersion(id: string) {
    try {
      const v = await api<{ content: JSONContent }>(`/api/w/${slug}/notes/${note.id}/versions/${id}`);
      setPreview({ id, content: v.content });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not open that version."));
    }
  }

  const others = editors.filter((id) => id !== myId);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="note-editor">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" aria-label={t("All notes")} onClick={onBack}>
          <ArrowLeftIcon />
        </Button>
        <Input
          aria-label={t("Note title")}
          value={title}
          maxLength={120}
          className="h-8 flex-1 font-semibold"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            const v = title.trim();
            if (v && v !== lastTitle.current) {
              lastTitle.current = v;
              rename.mutate(v);
            } else setTitle(lastTitle.current);
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-live="polite">
          {state === "loading"
            ? t("Opening…")
            : state === "error"
              ? t("Could not open this note.")
              : unsaved
                ? t("Saving…")
                : t("All changes saved")}
        </span>
        {others.length ? (
          <span className="flex items-center gap-1" title={others.map((id) => names[id] ?? "").join(", ")}>
            <span className="flex -space-x-1.5 rtl:space-x-reverse">
              {others.slice(0, 4).map((id) => (
                <UserAvatar key={id} name={names[id] ?? "?"} className="size-5 text-[9px] ring-2 ring-background" />
              ))}
            </span>
            {others.length === 1 ? t("1 other person editing") : t("{n} others editing", { n: others.length })}
          </span>
        ) : null}
        <div className="ms-auto flex items-center gap-0.5">
          <Button size="sm" variant="ghost" className="h-7" onClick={() => saveVersion.mutate()} disabled={state !== "ready"}>
            <SaveIcon /> {t("Save version")}
          </Button>
          <Button
            size="sm"
            variant={view === "history" ? "secondary" : "ghost"}
            className="h-7"
            aria-pressed={view === "history"}
            onClick={() => {
              setView(view === "history" ? "edit" : "history");
              setPreview(null);
            }}
          >
            <HistoryIcon /> {t("History")}
          </Button>
        </div>
      </div>
      {view === "history" ? (
        preview ? (
          <VersionPreview
            content={preview.content}
            onClose={() => setPreview(null)}
            onRestore={() => {
              if (!editor || !window.confirm(t("Replace the note with this version? Everyone editing will see the change.")))
                return;
              editor.commands.setContent(preview.content);
              setPreview(null);
              setView("edit");
              toast.success(t("Version restored"));
            }}
          />
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={t("Versions")}>
            {versions.data?.length ? (
              versions.data.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md p-2 text-start text-sm hover:bg-accent"
                    onClick={() => void openVersion(v.id)}
                  >
                    <HistoryIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex-1">{new Date(v.createdAt).toLocaleString()}</span>
                    <span className="text-xs text-muted-foreground">
                      {v.authorId ? (v.authorId === myId ? t("Saved by you") : (names[v.authorId] ?? "")) : t("Automatic")}
                    </span>
                  </button>
                </li>
              ))
            ) : (
              <li className="py-6 text-center text-sm text-muted-foreground">
                {versions.isLoading ? t("Loading…") : t("No versions yet. Use “Save version” to keep a copy.")}
              </li>
            )}
          </ul>
        )
      ) : (
        <>
          {editor ? <NoteToolbar editor={editor} /> : null}
          <div
            className={cn("note-editor min-h-0 flex-1 overflow-y-auto", state !== "ready" && "pointer-events-none opacity-60")}
          >
            <EditorContent editor={editor} />
          </div>
        </>
      )}
    </div>
  );
}

export function NotesPanel({ conversationId, onClose }: { conversationId: string | null; onClose: () => void }) {
  const t = useT();
  const { slug, myId, names } = useChat();
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const { data: summary } = useConversationSummary(conversationId ?? "");
  const notes = useQuery({
    queryKey: keys.notes(conversationId ?? "none"),
    queryFn: () => api<NoteSummaryDTO[]>(`/api/w/${slug}/conversations/${conversationId}/notes`),
    enabled: !!conversationId,
  });
  const create = useMutation({
    mutationFn: (title: string) =>
      api<NoteSummaryDTO>(`/api/w/${slug}/conversations/${conversationId}/notes`, { method: "POST", body: { title } }),
    onSuccess: (n) => {
      setNewTitle("");
      void qc.invalidateQueries({ queryKey: keys.notes(n.conversationId) });
      setOpenId(n.id);
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/w/${slug}/notes/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.notes(conversationId ?? "") }),
    onError: (e) => toast.error(e.message),
  });

  const open = notes.data?.find((n) => n.id === openId) ?? null;
  // The open note was deleted (by someone else) while I had it open.
  const vanished = openId !== null && notes.data !== undefined && !open;

  return (
    <PanelFrame title={t("Notes")} onClose={onClose} wide={!!open} testId="notes">
      {!conversationId ? (
        <p className="text-sm text-muted-foreground">{t("Open a conversation to see its notes.")}</p>
      ) : vanished ? (
        <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
          {t("This note was deleted.")}
          <Button size="sm" variant="outline" onClick={() => setOpenId(null)}>
            <ArrowLeftIcon /> {t("All notes")}
          </Button>
        </div>
      ) : open ? (
        <NoteEditorView key={open.id} note={open} onBack={() => setOpenId(null)} />
      ) : (
        <>
          {!summary?.archived ? (
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (newTitle.trim()) create.mutate(newTitle.trim());
              }}
            >
              <Input
                aria-label={t("New note title")}
                placeholder={t("New note title")}
                value={newTitle}
                maxLength={120}
                onChange={(e) => setNewTitle(e.target.value)}
              />
              <Button type="submit" disabled={!newTitle.trim() || create.isPending}>
                <PlusIcon /> {t("Create")}
              </Button>
            </form>
          ) : null}
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {notes.data?.length ? (
              notes.data.map((n) => (
                <li key={n.id} className="group relative">
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 rounded-md p-2 text-start hover:bg-accent"
                    onClick={() => setOpenId(n.id)}
                    data-testid="note-item"
                  >
                    <FileTextIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{n.title}</span>
                      {n.preview ? <span className="line-clamp-2 text-xs text-muted-foreground">{n.preview}</span> : null}
                      <span className="text-[11px] text-muted-foreground">
                        {t("Edited {time}", { time: t(shortTime(n.updatedAt)) })}
                        {n.updatedById ? ` · ${n.updatedById === myId ? t("you") : (names[n.updatedById] ?? "")}` : ""}
                      </span>
                    </span>
                  </button>
                  {n.createdById === myId || summary?.myRole === "ADMIN" ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-1.5 end-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                      aria-label={t("Delete note")}
                      onClick={() => {
                        if (window.confirm(t("Delete “{title}” and its history?", { title: n.title }))) remove.mutate(n.id);
                      }}
                    >
                      <Trash2Icon />
                    </Button>
                  ) : null}
                </li>
              ))
            ) : (
              <li className="py-6 text-center text-sm text-muted-foreground">
                {notes.isLoading ? t("Loading…") : t("No notes yet. Notes are shared documents everyone here can edit.")}
              </li>
            )}
          </ul>
        </>
      )}
    </PanelFrame>
  );
}
