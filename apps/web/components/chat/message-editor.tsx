"use client";

import { CODE_LANGUAGES, docToPlainText, type RichDoc, TEXT_COLORS, type TextColor } from "@teamhub/core/content";
import Mention from "@tiptap/extension-mention";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Placeholder } from "@tiptap/extensions";
import { type Editor, EditorContent, Extension, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import {
  BoldIcon,
  CodeIcon,
  CodeSquareIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  PaletteIcon,
  QuoteIcon,
  StrikethroughIcon,
  UnderlineIcon,
} from "lucide-react";
import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useRef, useState } from "react";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { TEXT_COLOR_CLASS } from "./rich-text";

export interface Mentionable {
  id: string;
  label: string;
  image?: string | null;
  hint?: string;
}

export interface MessageEditorHandle {
  focus: () => void;
  clear: () => void;
  insertText: (text: string) => void;
  isEmpty: () => boolean;
  getDoc: () => RichDoc;
  setDoc: (doc: RichDoc | null) => void;
}

interface Props {
  placeholder: string;
  initialContent?: RichDoc | null;
  /** Called on Enter (or Ctrl/Cmd+Enter). Return true to clear the editor. */
  onSubmit: (doc: RichDoc, plain: string) => boolean | void;
  onChange?: (doc: RichDoc, plain: string) => void;
  onEscape?: () => void;
  onFiles?: (files: File[]) => void;
  /** People (and @channel / @all where allowed) offered after "@". */
  mentionables: () => Mentionable[];
  toolbar?: boolean;
  autoFocus?: boolean;
  /** Extra controls at the end of the toolbar row (emoji, attach, send). */
  actions?: ReactNode;
  ariaLabel: string;
  className?: string;
}

// ── mention suggestions ─────────────────────────────────────
interface SuggestState {
  items: Mentionable[];
  index: number;
  rect: DOMRect | null;
  command: (item: { id: string; label: string }) => void;
}

const MAX_SUGGESTIONS = 8;

function filterMentionables(all: Mentionable[], query: string): Mentionable[] {
  const q = query.toLowerCase();
  const starts = all.filter((m) => m.label.toLowerCase().startsWith(q));
  const contains = all.filter((m) => !m.label.toLowerCase().startsWith(q) && m.label.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
}

function MentionMenu({ state, onPick }: { state: SuggestState; onPick: (m: Mentionable) => void }) {
  if (!state.rect || !state.items.length) return null;
  const below = state.rect.top < 280;
  return (
    <div
      role="listbox"
      aria-label="Mention someone"
      className="fixed z-50 w-64 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      style={
        below
          ? { left: state.rect.left, top: state.rect.bottom + 4 }
          : { left: state.rect.left, bottom: window.innerHeight - state.rect.top + 4 }
      }
    >
      {state.items.map((m, i) => (
        <button
          key={m.id}
          type="button"
          role="option"
          aria-selected={i === state.index}
          className={cn(
            "flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm",
            i === state.index ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
          )}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(m);
          }}
        >
          {m.id === "channel" || m.id === "all" ? (
            <span className="flex size-6 items-center justify-center rounded-full bg-muted text-xs font-semibold">@</span>
          ) : (
            <UserAvatar name={m.label} image={m.image} className="size-6" />
          )}
          <span className="min-w-0 flex-1 truncate">{m.id === "channel" || m.id === "all" ? `@${m.id}` : m.label}</span>
          {m.hint ? <span className="truncate text-xs text-muted-foreground">{m.hint}</span> : null}
        </button>
      ))}
    </div>
  );
}

// ── toolbar ─────────────────────────────────────────────────
function ToolButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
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

function LinkButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState("");
  const active = editor.isActive("link");
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setHref((editor.getAttributes("link").href as string | undefined) ?? "");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Link"
          title="Link"
          aria-pressed={active}
          className={cn(
            "rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground",
            active && "bg-accent text-foreground",
          )}
        >
          <LinkIcon className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            let url = href.trim();
            if (url && !/^(https?:|mailto:)/i.test(url)) url = `https://${url}`;
            const chain = editor.chain().focus().extendMarkRange("link");
            if (url) {
              if (editor.state.selection.empty && !active)
                chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
              else chain.setLink({ href: url }).run();
            } else chain.unsetLink().run();
            setOpen(false);
          }}
        >
          <Input
            autoFocus
            placeholder="https://example.com"
            value={href}
            onChange={(e) => setHref(e.target.value)}
            aria-label="Link address"
          />
          <div className="flex justify-end gap-2">
            {active ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setOpen(false);
                }}
              >
                Remove
              </Button>
            ) : null}
            <Button type="submit" size="sm">
              Save
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function ColorButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const current = editor.getAttributes("textStyle").color as string | undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Text color"
          title="Text color"
          className={cn("rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground", current && "bg-accent")}
        >
          <PaletteIcon className={cn("size-4", current && TEXT_COLOR_CLASS[current as TextColor])} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-auto gap-1 p-2" onCloseAutoFocus={(e) => e.preventDefault()}>
        {TEXT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            title={c}
            className={cn(
              "flex size-7 items-center justify-center rounded border font-bold hover:bg-accent",
              current === c && "ring-2 ring-ring",
            )}
            onClick={() => {
              editor.chain().focus().setColor(c).run();
              setOpen(false);
            }}
          >
            <span className={TEXT_COLOR_CLASS[c]}>A</span>
          </button>
        ))}
        <button
          type="button"
          className="rounded border px-2 text-xs hover:bg-accent"
          onClick={() => {
            editor.chain().focus().unsetColor().run();
            setOpen(false);
          }}
        >
          Default
        </button>
      </PopoverContent>
    </Popover>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
      language: (e.getAttributes("codeBlock").language as string | null) ?? "plaintext",
    }),
  });
  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => fn(editor.chain().focus()).run();
  return (
    <div
      // One row that scrolls sideways on narrow screens instead of wrapping under the text.
      className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&>*]:shrink-0"
      role="toolbar"
      aria-label="Formatting"
    >
      <ToolButton label="Bold (Ctrl+B)" active={s.bold} onClick={() => run((c) => c.toggleBold())}>
        <BoldIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Italic (Ctrl+I)" active={s.italic} onClick={() => run((c) => c.toggleItalic())}>
        <ItalicIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Underline (Ctrl+U)" active={s.underline} onClick={() => run((c) => c.toggleUnderline())}>
        <UnderlineIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Strikethrough" active={s.strike} onClick={() => run((c) => c.toggleStrike())}>
        <StrikethroughIcon className="size-4" />
      </ToolButton>
      <ColorButton editor={editor} />
      <LinkButton editor={editor} />
      <span className="mx-1 h-4 w-px bg-border" aria-hidden />
      <ToolButton label="Bulleted list" active={s.bullet} onClick={() => run((c) => c.toggleBulletList())}>
        <ListIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Numbered list" active={s.ordered} onClick={() => run((c) => c.toggleOrderedList())}>
        <ListOrderedIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Quote" active={s.quote} onClick={() => run((c) => c.toggleBlockquote())}>
        <QuoteIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Inline code" active={s.code} onClick={() => run((c) => c.toggleCode())}>
        <CodeIcon className="size-4" />
      </ToolButton>
      <ToolButton label="Code snippet" active={s.codeBlock} onClick={() => run((c) => c.toggleCodeBlock())}>
        <CodeSquareIcon className="size-4" />
      </ToolButton>
      {s.codeBlock ? (
        <select
          aria-label="Code language"
          value={s.language}
          onChange={(e) => run((c) => c.updateAttributes("codeBlock", { language: e.target.value }))}
          className="h-7 rounded border bg-background px-1 text-xs"
        >
          {CODE_LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

// ── editor ──────────────────────────────────────────────────
export const MessageEditor = forwardRef<MessageEditorHandle, Props>(function MessageEditor(
  {
    placeholder,
    initialContent,
    onSubmit,
    onChange,
    onEscape,
    onFiles,
    mentionables,
    toolbar = true,
    autoFocus,
    actions,
    ariaLabel,
    className,
  },
  ref,
) {
  const [suggest, setSuggest] = useState<SuggestState | null>(null);
  // The editor is created once; callbacks are read through refs so they always see current props.
  const latest = useRef({ onSubmit, onChange, onEscape, onFiles, mentionables });
  useEffect(() => {
    latest.current = { onSubmit, onChange, onEscape, onFiles, mentionables };
  });
  const suggestRef = useRef<SuggestState | null>(null);
  const updateSuggest = (s: SuggestState | null) => {
    suggestRef.current = s;
    setSuggest(s);
  };

  const submitRef = useRef<() => boolean>(() => false);

  // The extension callbacks below only read refs when the user types, never during render.
  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    content: initialContent ?? undefined,
    editorProps: {
      attributes: { "aria-label": ariaLabel, role: "textbox", "aria-multiline": "true", "data-testid": "message-editor" },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length && latest.current.onFiles) {
          latest.current.onFiles(files);
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
        if (files.length && latest.current.onFiles) {
          event.preventDefault();
          latest.current.onFiles(files);
          return true;
        }
        return false;
      },
    },
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["http", "https", "mailto"] },
      }),
      TextStyle,
      Color.configure({ types: ["textStyle"] }),
      Placeholder.configure({ placeholder }),
      // eslint-disable-next-line react-hooks/refs -- callbacks read refs on input, not during render
      Mention.configure({
        HTMLAttributes: { class: "mention" },
        renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`,
        renderHTML: ({ node, options }) => [
          "span",
          options.HTMLAttributes,
          `@${node.attrs.id === "channel" || node.attrs.id === "all" ? node.attrs.id : (node.attrs.label ?? node.attrs.id)}`,
        ],
        suggestion: {
          char: "@",
          items: ({ query }) => filterMentionables(latest.current.mentionables(), query),
          render: () => ({
            onStart: (p: SuggestionProps<Mentionable>) =>
              updateSuggest({ items: p.items, index: 0, rect: p.clientRect?.() ?? null, command: p.command }),
            onUpdate: (p: SuggestionProps<Mentionable>) =>
              updateSuggest({ items: p.items, index: 0, rect: p.clientRect?.() ?? null, command: p.command }),
            onKeyDown: ({ event }: SuggestionKeyDownProps) => {
              const s = suggestRef.current;
              if (!s || !s.items.length) return false;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const d = event.key === "ArrowDown" ? 1 : -1;
                updateSuggest({ ...s, index: (s.index + d + s.items.length) % s.items.length });
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                const item = s.items[s.index];
                if (item) s.command({ id: item.id, label: item.label });
                return true;
              }
              if (event.key === "Escape") {
                updateSuggest(null);
                return true;
              }
              return false;
            },
            onExit: () => updateSuggest(null),
          }),
        },
      }),
      Extension.create({
        name: "chatKeys",
        priority: 1000, // before the default Enter (new paragraph)
        addKeyboardShortcuts() {
          return {
            Enter: ({ editor: e }) => {
              // An open mention list takes Enter to pick a person.
              if (suggestRef.current?.items.length) return false;
              // Inside code snippets and lists Enter keeps its editing meaning; Ctrl/Cmd+Enter still sends.
              if (e.isActive("codeBlock") || e.isActive("listItem")) return false;
              return submitRef.current();
            },
            "Mod-Enter": () => submitRef.current(),
            Escape: () => {
              if (suggestRef.current || !latest.current.onEscape) return false;
              latest.current.onEscape();
              return true;
            },
          };
        },
      }),
    ],
    onUpdate: ({ editor: e }) => {
      const doc = e.getJSON() as RichDoc;
      latest.current.onChange?.(doc, docToPlainText(doc));
    },
  });

  useEffect(() => {
    submitRef.current = () => {
      if (!editor) return false;
      const doc = editor.getJSON() as RichDoc;
      const plain = docToPlainText(doc);
      const clear = latest.current.onSubmit(doc, plain);
      if (clear) editor.commands.clearContent(true);
      return true;
    };
  }, [editor]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor?.commands.focus("end"),
      clear: () => editor?.commands.clearContent(true),
      insertText: (text) => editor?.chain().focus().insertContent(text).run(),
      isEmpty: () => editor?.isEmpty ?? true,
      getDoc: () => (editor?.getJSON() as RichDoc | undefined) ?? { type: "doc", content: [] },
      setDoc: (doc) => {
        if (!editor) return;
        if (doc) editor.commands.setContent(doc);
        else editor.commands.clearContent();
      },
    }),
    [editor],
  );

  return (
    <div className={cn("message-editor", className)}>
      <EditorContent editor={editor} className="px-1" />
      {suggest ? (
        <MentionMenu
          state={suggest}
          onPick={(m) => {
            suggest.command({ id: m.id, label: m.label });
          }}
        />
      ) : null}
      {editor && (toolbar || actions) ? (
        <div className="mt-1 flex items-center gap-1">
          {toolbar ? <Toolbar editor={editor} /> : null}
          <div className="ms-auto flex shrink-0 items-center gap-0.5">{actions}</div>
        </div>
      ) : null}
    </div>
  );
});
