"use client";

import { docToPlainText, type RichDoc } from "@teamhub/core/content";
import { findSensitive, SENSITIVE_LABEL, type SensitiveKind } from "@teamhub/core/sensitive";
import { type AttachmentDTO, MAX_ATTACHMENTS_PER_MESSAGE, MAX_MESSAGE_LENGTH } from "@teamhub/core/realtime-types";
import { BarChart3Icon, PaperclipIcon, QuoteIcon, SendHorizontalIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMembers, useSendMessage } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { typingKey, useComposerFill, useComposerFocus, useQuote, useUploadStatus } from "@/lib/chat/stores";
import { discardUploaded, type UploadHandle, uploadFile } from "@/lib/chat/uploads";
import { FileCard } from "./attachments";
import { DrivePickerButton } from "./drive-picker";
import { EmojiPicker } from "./emoji-picker";
import { PollDialog } from "./poll";
import { COMMAND_RE, CommandSuggestions, EphemeralNote, runCommand, useSlashCommands } from "./slash-commands";
import { type Mentionable, MessageEditor, type MessageEditorHandle } from "./message-editor";
import { useT } from "@/lib/i18n/client";

const TYPING_REFRESH_MS = 3_000;
const TYPING_IDLE_MS = 4_000;
const DRAFT_PREFIX = "teamhub-draft:";

function loadDraft(key: string): RichDoc | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + key);
    const doc = raw ? (JSON.parse(raw) as RichDoc) : null;
    return doc?.type === "doc" ? doc : null;
  } catch {
    return null;
  }
}

function saveDraft(key: string, doc: RichDoc | null) {
  try {
    if (doc) localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(doc));
    else localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // storage full or disabled: drafts are best-effort
  }
}

interface PendingUpload {
  localId: string;
  name: string;
  size: number;
  mime: string;
  progress: number;
  handle: UploadHandle | null;
  attachment?: AttachmentDTO;
}

export function Composer({
  conversationId,
  threadId,
  placeholder,
  disabledReason,
  allowSpecialMentions,
  compact,
}: {
  conversationId: string;
  /** Set for the thread reply box. */
  threadId?: string;
  placeholder: string;
  disabledReason?: string;
  /** @channel / @all are offered in channels, subject to my role. */
  allowSpecialMentions: boolean;
  compact?: boolean;
}) {
  const t = useT();
  const { socket, slug, names, myId, perms, uploadsEnabled, drivePicker } = useChat();
  const send = useSendMessage(conversationId);
  const [pollOpen, setPollOpen] = useState(false);
  const key = typingKey(conversationId, threadId);
  const { data: members } = useMembers(conversationId);
  const quote = useQuote((s) => s.byKey[key]);
  const statusById = useUploadStatus((s) => s.byId);
  const editor = useRef<MessageEditorHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [initialDraft] = useState(() => (typeof window === "undefined" ? null : loadDraft(key)));
  const [empty, setEmpty] = useState(() => !initialDraft);
  const [plainText, setPlainText] = useState("");
  const [ephemeral, setEphemeral] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const commandPrefix = /^\/([\w-]*)$/.exec(plainText)?.[1];
  const commands = useSlashCommands(slug, commandPrefix !== undefined);
  const lastTypingSent = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const stopTyping = useCallback(() => {
    clearTimeout(idleTimer.current);
    if (lastTypingSent.current) socket?.emit("typing:set", { conversationId, threadId: threadId ?? null, typing: false });
    lastTypingSent.current = 0;
  }, [socket, conversationId, threadId]);

  useEffect(
    () => () => {
      clearTimeout(idleTimer.current);
      clearTimeout(draftTimer.current);
    },
    [],
  );

  // Focus requests from "Reply with quote" and the thread panel.
  const focusAt = useComposerFocus((s) => (s.key === key ? s.at : 0));
  useEffect(() => {
    if (focusAt) editor.current?.focus();
  }, [focusAt]);

  // Text from the assistant replaces what is in the box; the person edits it and sends it themselves.
  const fillAt = useComposerFill((s) => (s.key === key ? s.at : 0));
  useEffect(() => {
    if (!fillAt) return;
    const lines = useComposerFill.getState().text.split("\n");
    editor.current?.setDoc({
      type: "doc",
      content: lines.map((l) => (l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" })),
    });
    editor.current?.focus();
  }, [fillAt]);

  const mentionables = useCallback((): Mentionable[] => {
    const people = (members ?? [])
      .filter((m) => m.userId !== myId)
      .map((m) => ({ id: m.userId, label: m.name, image: m.image, hint: m.email.split("@")[0] }));
    const special: Mentionable[] = [];
    if (allowSpecialMentions && perms.mentionChannel)
      special.push({ id: "channel", label: "channel", hint: t("Everyone in this channel") });
    if (allowSpecialMentions && perms.mentionAll) special.push({ id: "all", label: "all", hint: t("Everyone, including away") });
    return [...special, ...people];
  }, [members, myId, allowSpecialMentions, perms, t]);

  const addFiles = useCallback(
    (files: File[]) => {
      if (!uploadsEnabled) {
        toast.error(t("File sharing is not set up on this server."));
        return;
      }
      const room = MAX_ATTACHMENTS_PER_MESSAGE - uploads.length;
      if (files.length > room) toast.error(t("Up to {n} files per message.", { n: MAX_ATTACHMENTS_PER_MESSAGE }));
      for (const file of files.slice(0, Math.max(room, 0))) {
        const localId = crypto.randomUUID();
        const handle = uploadFile(slug, conversationId, file, (progress) =>
          setUploads((u) => u.map((x) => (x.localId === localId ? { ...x, progress } : x))),
        );
        setUploads((u) => [
          ...u,
          { localId, name: file.name || "pasted-file", size: file.size, mime: file.type, progress: 0, handle },
        ]);
        handle.promise.then(
          (attachment) =>
            setUploads((u) => u.map((x) => (x.localId === localId ? { ...x, progress: 1, handle: null, attachment } : x))),
          (e: unknown) => {
            setUploads((u) => u.filter((x) => x.localId !== localId));
            if (!(e instanceof DOMException && e.name === "AbortError"))
              toast.error(`${file.name}: ${e instanceof Error ? e.message : t("Upload failed.")}`);
          },
        );
      }
    },
    [uploadsEnabled, uploads.length, slug, conversationId, t],
  );

  const removeUpload = (u: PendingUpload) => {
    u.handle?.abort();
    if (u.attachment) discardUploaded(slug, u.attachment.id);
    setUploads((list) => list.filter((x) => x.localId !== u.localId));
  };

  const uploading = uploads.some((u) => !u.attachment);
  const ready = uploads.flatMap((u) => (u.attachment ? [statusById[u.attachment.id] ?? u.attachment] : []));
  const blocked = ready.some((a) => a.status === "INFECTED" || a.status === "FAILED");

  const [sensitiveWarning, setSensitiveWarning] = useState<{ doc: RichDoc; plain: string; kinds: SensitiveKind[] } | null>(null);
  const submit = (doc: RichDoc, plain: string): boolean => {
    if (uploading) {
      toast.message(t("Wait for the upload to finish."));
      return false;
    }
    if (blocked) {
      toast.error(t("Remove the blocked file first."));
      return false;
    }
    if (!plain.trim() && !ready.length) return false;
    if (COMMAND_RE.test(plain.trim()) && !ready.length) {
      if (running) return false;
      setRunning(true);
      runCommand(slug, { conversationId, text: plain.trim(), ...(threadId ? { threadId } : {}) })
        .then((r) => {
          editor.current?.clear();
          saveDraft(key, null);
          setEmpty(true);
          setPlainText("");
          setEphemeral(r.ephemeral);
        })
        .catch((e: unknown) => toast.error(e instanceof Error ? e.message : t("That command did not work.")))
        .finally(() => setRunning(false));
      return false;
    }
    if (plain.length > MAX_MESSAGE_LENGTH) {
      toast.error(t("Messages can be up to {n} characters.", { n: MAX_MESSAGE_LENGTH.toLocaleString() }));
      return false;
    }
    // Card numbers and national IDs: ask first. The editor keeps the text until they decide.
    const sensitive = findSensitive(plain);
    if (sensitive.length) {
      setSensitiveWarning({ doc, plain, kinds: sensitive });
      return false;
    }
    dispatch(doc, plain);
    return true;
  };

  const dispatch = (doc: RichDoc, plain: string) => {
    send({ content: doc, body: plain, parentId: threadId, quotedId: quote?.id, attachments: ready });
    setUploads([]);
    useQuote.getState().set(key, null);
    clearTimeout(draftTimer.current);
    saveDraft(key, null);
    setEmpty(true);
    stopTyping();
  };

  if (disabledReason) {
    return <div className="border-t px-4 py-3 text-center text-sm text-muted-foreground">{disabledReason}</div>;
  }

  const quotedName = quote ? (quote.senderId ? (names[quote.senderId] ?? t("Former member")) : "TeamHub") : "";

  return (
    <div
      className={compact ? "p-2" : "border-t p-3"}
      onDragOver={(e) => {
        if (uploadsEnabled && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!uploadsEnabled || !e.dataTransfer.files.length) return;
        e.preventDefault();
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {pollOpen ? <PollDialog conversationId={conversationId} open onOpenChange={setPollOpen} /> : null}
      <div className="rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/40">
        {quote ? (
          <div
            className="mb-2 flex items-start gap-2 rounded-md border-s-4 border-primary/50 bg-muted/60 px-2 py-1 text-xs"
            data-testid="quote-banner"
          >
            <QuoteIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{t("Replying to {name}", { name: quotedName })}</p>
              <p className="line-clamp-2 text-muted-foreground">{quote.body}</p>
            </div>
            <button
              type="button"
              aria-label={t("Cancel quote")}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent"
              onClick={() => useQuote.getState().set(key, null)}
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ) : null}
        {uploads.length ? (
          <div className="mb-2 flex flex-wrap gap-2">
            {uploads.map((u) => (
              <FileCard
                key={u.localId}
                a={
                  u.attachment
                    ? (statusById[u.attachment.id] ?? u.attachment)
                    : {
                        id: u.localId,
                        conversationId,
                        messageId: null,
                        uploaderId: myId,
                        name: u.name,
                        mime: u.mime,
                        size: u.size,
                        width: null,
                        height: null,
                        hasThumb: false,
                        status: "CLEAN",
                        createdAt: "",
                      }
                }
                progress={u.attachment ? undefined : u.progress}
                onRemove={() => removeUpload(u)}
              />
            ))}
          </div>
        ) : null}
        {ephemeral ? <EphemeralNote text={ephemeral} onDismiss={() => setEphemeral(null)} /> : null}
        {commandPrefix !== undefined && commands.data ? (
          <CommandSuggestions
            commands={commands.data}
            prefix={commandPrefix}
            onPick={(c) => {
              editor.current?.clear();
              editor.current?.insertText(`/${c} `);
              editor.current?.focus();
            }}
          />
        ) : null}
        <MessageEditor
          key={key}
          ref={editor}
          ariaLabel={placeholder}
          placeholder={placeholder}
          initialContent={initialDraft}
          autoFocus={!compact}
          toolbar={!compact}
          mentionables={mentionables}
          onFiles={uploadsEnabled ? addFiles : undefined}
          onSubmit={submit}
          onEscape={quote ? () => useQuote.getState().set(key, null) : undefined}
          onChange={(doc, plain) => {
            setEmpty(!plain.trim());
            setPlainText(plain);
            clearTimeout(draftTimer.current);
            draftTimer.current = setTimeout(() => saveDraft(key, plain.trim() ? doc : null), 400);
            const now = Date.now();
            if (plain && now - lastTypingSent.current > TYPING_REFRESH_MS) {
              socket?.emit("typing:set", { conversationId, threadId: threadId ?? null, typing: true });
              lastTypingSent.current = now;
            }
            clearTimeout(idleTimer.current);
            idleTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
          }}
          actions={
            <>
              <EmojiPicker align="end" onPick={(e) => editor.current?.insertText(e)} label={t("Insert emoji")} />
              {!threadId ? (
                <button
                  type="button"
                  aria-label={t("Create a poll")}
                  title={t("Create a poll")}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => setPollOpen(true)}
                >
                  <BarChart3Icon className="size-4" />
                </button>
              ) : null}
              {drivePicker ? (
                <DrivePickerButton
                  config={drivePicker}
                  onPick={(links) => {
                    editor.current?.insertText(links.map((l) => `${l.name}: ${l.url}`).join("\n"));
                    editor.current?.focus();
                  }}
                />
              ) : null}
              {uploadsEnabled ? (
                <>
                  <button
                    type="button"
                    aria-label={t("Attach files")}
                    title={t("Attach files")}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={() => fileInput.current?.click()}
                  >
                    <PaperclipIcon className="size-4" />
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    data-testid="file-input"
                    onChange={(e) => {
                      addFiles(Array.from(e.target.files ?? []));
                      e.target.value = "";
                    }}
                  />
                </>
              ) : null}
              <Button
                type="button"
                size="icon-sm"
                aria-label={t("Send")}
                disabled={(empty && !ready.length) || uploading}
                onClick={() => {
                  const doc = editor.current?.getDoc();
                  if (doc && submit(doc, docToPlainText(doc))) editor.current?.clear();
                }}
              >
                <SendHorizontalIcon />
              </Button>
            </>
          }
        />
      </div>
      {compact ? null : (
        <p className="mt-1 hidden text-[11px] text-muted-foreground sm:block">
          {t("Enter to send · Shift+Enter for a new line · @ to mention")}
          {uploadsEnabled ? ` · ${t("paste or drop files to attach")}` : ""}
        </p>
      )}
      <Dialog open={sensitiveWarning !== null} onOpenChange={(o) => !o && setSensitiveWarning(null)}>
        <DialogContent data-testid="sensitive-warning">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlertIcon className="size-5 text-warning" aria-hidden /> {t("Sensitive information")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "This message looks like it contains {what}. Chat is not the place for customer card or ID numbers: anyone in this chat can read and copy them.",
                {
                  what: (sensitiveWarning?.kinds ?? []).map((k) => t(SENSITIVE_LABEL[k])).join(", "),
                },
              )}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("If you send it anyway, that is recorded in the audit log.")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSensitiveWarning(null)} autoFocus>
              {t("Edit message")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const w = sensitiveWarning;
                setSensitiveWarning(null);
                if (!w) return;
                dispatch(w.doc, w.plain);
                editor.current?.clear();
              }}
            >
              {t("Send anyway")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
