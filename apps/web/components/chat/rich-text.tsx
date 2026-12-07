"use client";

import type { BlockNode, InlineNode, Mark, RichDoc, TextColor } from "@teamhub/core/content";
import type { MentionSet } from "@teamhub/core/content";
import { common, createLowlight } from "lowlight";
import { Fragment, memo, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const lowlight = createLowlight(common);
const LANGUAGE_ALIAS: Record<string, string> = { html: "xml", plaintext: "plaintext" };

export const TEXT_COLOR_CLASS: Record<TextColor, string> = {
  red: "text-red-600 dark:text-red-400",
  orange: "text-orange-600 dark:text-orange-400",
  green: "text-green-700 dark:text-green-400",
  blue: "text-blue-600 dark:text-blue-400",
  purple: "text-purple-600 dark:text-purple-400",
  gray: "text-muted-foreground",
};

type Hast = { type: string; value?: string; tagName?: string; properties?: { className?: string[] }; children?: Hast[] };

function hastToReact(nodes: Hast[] | undefined, key = "h"): ReactNode[] {
  return (nodes ?? []).map((n, i) => {
    if (n.type === "text") return n.value ?? "";
    if (n.type === "element") {
      return (
        <span key={`${key}-${i}`} className={n.properties?.className?.join(" ")}>
          {hastToReact(n.children, `${key}-${i}`)}
        </span>
      );
    }
    return null;
  });
}

function CodeBlock({ code, language }: { code: string; language: string | null }) {
  let children: ReactNode = code;
  const lang = language ? (LANGUAGE_ALIAS[language] ?? language) : null;
  if (lang && lang !== "plaintext" && lowlight.registered(lang)) {
    try {
      children = hastToReact(lowlight.highlight(lang, code).children as Hast[]);
    } catch {
      children = code;
    }
  }
  return (
    <pre className="hljs my-1 overflow-x-auto rounded-md border bg-muted/70 p-3 font-mono text-[13px] leading-relaxed">
      {language && language !== "plaintext" ? (
        <span className="mb-1 block text-[10px] tracking-wide text-muted-foreground uppercase select-none">{language}</span>
      ) : null}
      <code>{children}</code>
    </pre>
  );
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Turns URLs in plain text into links (for messages without rich content). */
export function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <ExternalLink key={start} href={m[0]}>
        {m[0]}
      </ExternalLink>,
    );
    last = start + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer ugc"
      className="text-primary underline underline-offset-2 hover:opacity-80"
    >
      {children}
    </a>
  );
}

interface Ctx {
  myId: string;
  names: Record<string, string>;
}

function MentionChip({ id, label, ctx }: { id: string; label: string; ctx: Ctx }) {
  const special = id === "channel" || id === "all";
  const me = id === ctx.myId;
  const text = special ? id : (ctx.names[id] ?? label);
  return (
    <span
      className={cn(
        "rounded px-0.5 font-medium",
        me || special ? "bg-amber-200/70 text-amber-950 dark:bg-amber-400/25 dark:text-amber-100" : "bg-primary/10 text-primary",
      )}
      data-mention={id}
    >
      @{text}
    </span>
  );
}

function applyMarks(content: ReactNode, marks: Mark[] | undefined, key: string): ReactNode {
  let node = content;
  for (const mark of marks ?? []) {
    switch (mark.type) {
      case "bold":
        node = <strong key={key}>{node}</strong>;
        break;
      case "italic":
        node = <em key={key}>{node}</em>;
        break;
      case "underline":
        node = <u key={key}>{node}</u>;
        break;
      case "strike":
        node = <s key={key}>{node}</s>;
        break;
      case "code":
        node = (
          <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
            {node}
          </code>
        );
        break;
      case "link":
        node = (
          <ExternalLink key={key} href={mark.attrs.href}>
            {node}
          </ExternalLink>
        );
        break;
      case "textStyle":
        node = (
          <span key={key} className={TEXT_COLOR_CLASS[mark.attrs.color]}>
            {node}
          </span>
        );
        break;
    }
  }
  return node;
}

function renderInline(nodes: InlineNode[] | undefined, ctx: Ctx, key: string): ReactNode[] {
  return (nodes ?? []).map((n, i) => {
    const k = `${key}-${i}`;
    if (n.type === "hardBreak") return <br key={k} />;
    if (n.type === "mention") return <MentionChip key={k} id={n.attrs.id} label={n.attrs.label} ctx={ctx} />;
    const hasLink = n.marks?.some((m) => m.type === "link");
    return <Fragment key={k}>{applyMarks(hasLink ? n.text : linkify(n.text), n.marks, k)}</Fragment>;
  });
}

function renderBlocks(blocks: BlockNode[], ctx: Ctx, key = "b"): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}-${i}`;
    switch (b.type) {
      case "paragraph":
        return (
          <p key={k} className="min-h-[1lh]">
            {renderInline(b.content, ctx, k)}
          </p>
        );
      case "blockquote":
        return (
          <blockquote key={k} className="my-1 border-l-4 border-muted-foreground/30 pl-3 text-muted-foreground">
            {renderBlocks(b.content, ctx, k)}
          </blockquote>
        );
      case "bulletList":
        return (
          <ul key={k} className="my-1 list-disc pl-6">
            {b.content.map((li, j) => (
              <li key={`${k}-${j}`}>{renderBlocks(li.content, ctx, `${k}-${j}`)}</li>
            ))}
          </ul>
        );
      case "orderedList":
        return (
          <ol key={k} className="my-1 list-decimal pl-6" start={b.attrs?.start}>
            {b.content.map((li, j) => (
              <li key={`${k}-${j}`}>{renderBlocks(li.content, ctx, `${k}-${j}`)}</li>
            ))}
          </ol>
        );
      case "codeBlock":
        return <CodeBlock key={k} code={b.content?.[0]?.text ?? ""} language={b.attrs.language} />;
      default:
        return null;
    }
  });
}

/** Renders a message: rich content when present, otherwise its plain text with links. */
export const RichText = memo(function RichText({
  content,
  body,
  myId,
  names,
  className,
}: {
  content: RichDoc | null;
  body: string;
  mentions?: MentionSet;
  myId: string;
  names: Record<string, string>;
  className?: string;
}) {
  return (
    <div className={cn("text-sm break-words [&_p]:whitespace-pre-wrap", className)}>
      {content ? renderBlocks(content.content, { myId, names }) : <p className="whitespace-pre-wrap">{linkify(body)}</p>}
    </div>
  );
});
