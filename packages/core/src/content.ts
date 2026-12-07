/**
 * Rich message content: a strict, whitelisted subset of the TipTap/ProseMirror JSON format.
 *
 * The server never stores what the client sent as-is. `sanitizeDoc` rebuilds the document node by node,
 * keeping only known node types, marks and attributes, so stored content is always safe to render.
 * Plain text (for previews, notifications and search) and mentions are derived here on the server.
 *
 * Client-safe: no database or Node imports.
 */

export const MAX_CONTENT_JSON = 64_000;
const MAX_DEPTH = 6;

/** Text colors offered in the composer. Stored by name; the renderer maps names to theme-aware colors. */
export const TEXT_COLORS = ["red", "orange", "green", "blue", "purple", "gray"] as const;
export type TextColor = (typeof TEXT_COLORS)[number];

/** Languages offered for code snippets (syntax highlighting). */
export const CODE_LANGUAGES = [
  "plaintext",
  "javascript",
  "typescript",
  "json",
  "html",
  "css",
  "sql",
  "python",
  "bash",
  "php",
  "java",
  "csharp",
  "go",
  "yaml",
  "markdown",
] as const;

export type Mark =
  | { type: "bold" | "italic" | "underline" | "strike" | "code" }
  | { type: "link"; attrs: { href: string } }
  | { type: "textStyle"; attrs: { color: TextColor } };

/** `id` is a user id, or "channel" / "all" for the special mentions. */
export type MentionNode = { type: "mention"; attrs: { id: string; label: string } };
export type InlineNode = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" } | MentionNode;

export type BlockNode =
  | { type: "paragraph"; content?: InlineNode[] }
  | { type: "blockquote"; content: BlockNode[] }
  | { type: "bulletList"; content: ListItemNode[] }
  | { type: "orderedList"; attrs?: { start: number }; content: ListItemNode[] }
  | { type: "codeBlock"; attrs: { language: string | null }; content?: { type: "text"; text: string }[] };

export type ListItemNode = { type: "listItem"; content: BlockNode[] };
export type RichDoc = { type: "doc"; content: BlockNode[] };

export class ContentError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Only absolute http(s) and mailto links survive. Anything else (javascript:, data:, relative) is dropped. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || href.length > 2048) return null;
  try {
    const url = new URL(href.trim());
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function sanitizeMarks(raw: unknown): Mark[] | undefined {
  const out: Mark[] = [];
  const seen = new Set<string>();
  for (const m of arr(raw)) {
    if (!isObj(m) || typeof m.type !== "string" || seen.has(m.type)) continue;
    const attrs = isObj(m.attrs) ? m.attrs : {};
    switch (m.type) {
      case "bold":
      case "italic":
      case "underline":
      case "strike":
      case "code":
        out.push({ type: m.type });
        break;
      case "link": {
        const href = safeHref(attrs.href);
        if (href) out.push({ type: "link", attrs: { href } });
        break;
      }
      case "textStyle":
        if ((TEXT_COLORS as readonly string[]).includes(attrs.color as string)) {
          out.push({ type: "textStyle", attrs: { color: attrs.color as TextColor } });
        }
        break;
      default:
        continue; // unknown marks are dropped, not rejected
    }
    seen.add(m.type);
  }
  return out.length ? out : undefined;
}

function sanitizeInline(raw: unknown[]): InlineNode[] {
  const out: InlineNode[] = [];
  for (const n of raw) {
    if (!isObj(n)) throw new ContentError("Invalid message content.");
    if (n.type === "text") {
      if (typeof n.text !== "string" || n.text.length === 0) continue;
      const marks = sanitizeMarks(n.marks);
      out.push(marks ? { type: "text", text: n.text, marks } : { type: "text", text: n.text });
    } else if (n.type === "hardBreak") {
      out.push({ type: "hardBreak" });
    } else if (n.type === "mention") {
      const attrs = isObj(n.attrs) ? n.attrs : {};
      const id = typeof attrs.id === "string" ? attrs.id.slice(0, 64) : "";
      const label = typeof attrs.label === "string" ? attrs.label.slice(0, 80) : "";
      if (!id) continue;
      out.push({ type: "mention", attrs: { id, label: label || id } });
    } else {
      throw new ContentError(`Unsupported content: ${String(n.type)}`);
    }
  }
  return out;
}

function sanitizeBlocks(raw: unknown, depth: number): BlockNode[] {
  if (depth > MAX_DEPTH) throw new ContentError("Content is nested too deeply.");
  const out: BlockNode[] = [];
  for (const n of arr(raw)) {
    if (!isObj(n)) throw new ContentError("Invalid message content.");
    switch (n.type) {
      case "paragraph": {
        const content = sanitizeInline(arr(n.content));
        out.push(content.length ? { type: "paragraph", content } : { type: "paragraph" });
        break;
      }
      case "blockquote":
        out.push({ type: "blockquote", content: sanitizeBlocks(n.content, depth + 1) });
        break;
      case "bulletList":
      case "orderedList": {
        const items: ListItemNode[] = arr(n.content).map((li) => {
          if (!isObj(li) || li.type !== "listItem") throw new ContentError("Invalid list.");
          return { type: "listItem", content: sanitizeBlocks(li.content, depth + 1) };
        });
        if (n.type === "bulletList") out.push({ type: "bulletList", content: items });
        else {
          const start =
            isObj(n.attrs) && Number.isInteger(n.attrs.start) ? Math.min(Math.max(n.attrs.start as number, 0), 9999) : 1;
          out.push(
            start === 1 ? { type: "orderedList", content: items } : { type: "orderedList", attrs: { start }, content: items },
          );
        }
        break;
      }
      case "codeBlock": {
        const lang = isObj(n.attrs) ? n.attrs.language : null;
        const language = (CODE_LANGUAGES as readonly string[]).includes(lang as string) ? (lang as string) : null;
        const text = arr(n.content)
          .map((t) => (isObj(t) && typeof t.text === "string" ? t.text : ""))
          .join("");
        out.push(
          text
            ? { type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] }
            : { type: "codeBlock", attrs: { language } },
        );
        break;
      }
      default:
        throw new ContentError(`Unsupported content: ${String(n.type)}`);
    }
  }
  return out;
}

/** Rebuilds a document from untrusted JSON. Throws ContentError for unsupported structures. */
export function sanitizeDoc(input: unknown): RichDoc {
  if (!isObj(input) || input.type !== "doc") throw new ContentError("Invalid message content.");
  if (JSON.stringify(input).length > MAX_CONTENT_JSON) throw new ContentError("Message is too long.");
  const content = sanitizeBlocks(input.content, 0);
  // Trim empty paragraphs at both ends (Enter-to-send leaves them behind).
  const isEmpty = (b: BlockNode | undefined) => b?.type === "paragraph" && !b.content?.length;
  while (content.length && isEmpty(content[0])) content.shift();
  while (content.length && isEmpty(content[content.length - 1])) content.pop();
  return { type: "doc", content };
}

function inlineText(nodes: InlineNode[] | undefined): string {
  return (nodes ?? []).map((n) => (n.type === "text" ? n.text : n.type === "hardBreak" ? "\n" : `@${n.attrs.label}`)).join("");
}

function blocksText(blocks: BlockNode[], indent = ""): string[] {
  const lines: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case "paragraph":
        lines.push(indent + inlineText(b.content));
        break;
      case "blockquote":
        lines.push(...blocksText(b.content).map((l) => `${indent}> ${l}`));
        break;
      case "bulletList":
      case "orderedList":
        b.content.forEach((li, i) => {
          const marker = b.type === "bulletList" ? "- " : `${(b.type === "orderedList" ? (b.attrs?.start ?? 1) : 1) + i}. `;
          const [first = "", ...rest] = blocksText(li.content);
          lines.push(indent + marker + first, ...rest.map((l) => indent + "  " + l));
        });
        break;
      case "codeBlock":
        lines.push(...(b.content?.[0]?.text ?? "").split("\n").map((l) => indent + l));
        break;
    }
  }
  return lines;
}

/** Plain-text rendering used for previews, notifications, search and the `body` column. */
export function docToPlainText(doc: RichDoc): string {
  return blocksText(doc.content).join("\n").trim();
}

/** Wraps plain text (API clients, older messages) into a document. */
export function plainTextToDoc(text: string): RichDoc {
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  return {
    type: "doc",
    content: paragraphs.map((p) => (p ? { type: "paragraph", content: [{ type: "text", text: p }] } : { type: "paragraph" })),
  };
}

export interface MentionSet {
  userIds: string[];
  channel: boolean;
  all: boolean;
}

/** Collects @user, @channel and @all mentions from a document. */
export function extractMentions(doc: RichDoc): MentionSet {
  const users = new Set<string>();
  let channel = false;
  let all = false;
  const visitInline = (nodes?: InlineNode[]) => {
    for (const n of nodes ?? []) {
      if (n.type !== "mention") continue;
      if (n.attrs.id === "channel") channel = true;
      else if (n.attrs.id === "all") all = true;
      else users.add(n.attrs.id);
    }
  };
  const visit = (blocks: BlockNode[]) => {
    for (const b of blocks) {
      if (b.type === "paragraph") visitInline(b.content);
      else if (b.type === "blockquote") visit(b.content);
      else if (b.type === "bulletList" || b.type === "orderedList") b.content.forEach((li) => visit(li.content));
    }
  };
  visit(doc.content);
  return { userIds: [...users], channel, all };
}

/** True when the document only holds plain paragraphs of unmarked text, so storing it adds nothing over `body`. */
export function isPlainDoc(doc: RichDoc): boolean {
  return doc.content.every((b) => b.type === "paragraph" && (b.content ?? []).every((n) => n.type === "text" && !n.marks));
}

/** Validates a reaction: one emoji sequence (flags, skin tones and ZWJ sequences included), nothing else. */
export function isEmoji(value: string): boolean {
  if (value.length === 0 || value.length > 32) return false;
  return (
    /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[‍️⃣#*0-9])+$/u.test(value) &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value)
  );
}
