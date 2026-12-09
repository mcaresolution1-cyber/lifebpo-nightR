import { describe, expect, it } from "vitest";
import { docToPlainText, extractMentions, isEmoji, isPlainDoc, plainTextToDoc, safeHref, sanitizeDoc } from "../src/content";

const p = (...content: unknown[]) => ({ type: "paragraph", content });
const t = (text: string, marks?: unknown[]) => ({ type: "text", text, ...(marks ? { marks } : {}) });

describe("sanitizeDoc", () => {
  it("keeps supported formatting and drops unknown marks and attributes", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        p(
          t("bold", [{ type: "bold" }, { type: "bold" }, { type: "superpower" }]),
          t(" red", [{ type: "textStyle", attrs: { color: "red", font: "x" } }]),
        ),
        { type: "blockquote", content: [p(t("quoted"))], attrs: { onclick: "x" } },
        { type: "codeBlock", attrs: { language: "sql" }, content: [t("select 1")] },
      ],
      evil: true,
    });
    expect(doc).toEqual({
      type: "doc",
      content: [
        p(t("bold", [{ type: "bold" }]), t(" red", [{ type: "textStyle", attrs: { color: "red" } }])),
        { type: "blockquote", content: [p(t("quoted"))] },
        { type: "codeBlock", attrs: { language: "sql" }, content: [t("select 1")] },
      ],
    });
  });

  it("drops unsafe links and unknown colors and languages", () => {
    const doc = sanitizeDoc({
      type: "doc",
      content: [
        p(
          t("a", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]),
          t("b", [{ type: "link", attrs: { href: "https://example.com/x?y=1" } }]),
          t("c", [{ type: "textStyle", attrs: { color: "#ff0000" } }]),
        ),
        { type: "codeBlock", attrs: { language: "brainfuck" }, content: [t("+")] },
      ],
    });
    expect(doc.content[0]).toEqual(p(t("a"), t("b", [{ type: "link", attrs: { href: "https://example.com/x?y=1" } }]), t("c")));
    expect(doc.content[1]).toMatchObject({ attrs: { language: null } });
    expect(safeHref("mailto:a@b.test")).toBe("mailto:a@b.test");
    expect(safeHref("/relative")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
  });

  it("rejects unsupported nodes, deep nesting and oversized documents", () => {
    expect(() => sanitizeDoc({ type: "doc", content: [{ type: "image", attrs: { src: "x" } }] })).toThrow();
    expect(() => sanitizeDoc({ type: "doc", content: [p({ type: "iframe" })] })).toThrow();
    let deep: unknown = p(t("x"));
    for (let i = 0; i < 10; i++) deep = { type: "blockquote", content: [deep] };
    expect(() => sanitizeDoc({ type: "doc", content: [deep] })).toThrow(/nested/);
    expect(() => sanitizeDoc({ type: "doc", content: [p(t("x".repeat(70_000)))] })).toThrow(/too long/);
    expect(() => sanitizeDoc("<b>hi</b>")).toThrow();
  });

  it("trims empty paragraphs at both ends", () => {
    expect(sanitizeDoc({ type: "doc", content: [p(), p(t("hi")), p(), p()] }).content).toEqual([p(t("hi"))]);
  });
});

describe("plain text and mentions", () => {
  const doc = sanitizeDoc({
    type: "doc",
    content: [
      p(t("Hi "), { type: "mention", attrs: { id: "u1", label: "Sara" } }, t(" and "), {
        type: "mention",
        attrs: { id: "channel", label: "channel" },
      }),
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [p(t("one"))] },
          { type: "listItem", content: [p(t("two"))] },
        ],
      },
      { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [p(t("three"))] }] },
      { type: "blockquote", content: [p(t("q "), { type: "mention", attrs: { id: "u2", label: "Ali" } })] },
    ],
  });

  it("renders plain text for previews and search", () => {
    expect(docToPlainText(doc)).toBe("Hi @Sara and @channel\n- one\n- two\n3. three\n> q @Ali");
  });

  it("collects mentions", () => {
    expect(extractMentions(doc)).toEqual({ userIds: ["u1", "u2"], channel: true, all: false });
  });

  it("detects documents with no formatting", () => {
    expect(isPlainDoc(plainTextToDoc("a\nb"))).toBe(true);
    expect(isPlainDoc(doc)).toBe(false);
  });
});

describe("isEmoji", () => {
  it("accepts emoji sequences only", () => {
    for (const e of ["👍", "👍🏽", "❤️", "🇵🇰", "👩‍💻", "🎉"]) expect(isEmoji(e), e).toBe(true);
    for (const e of ["", "a", "👍x", "<script>", "1", "👍 "]) expect(isEmoji(e), e).toBe(false);
  });
});
