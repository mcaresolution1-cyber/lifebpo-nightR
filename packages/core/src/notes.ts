import { type Note, type Prisma, prisma } from "@teamhub/db";
import * as Y from "yjs";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership, stampActivity } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import type { NoteSummaryDTO } from "./realtime-types";

/** The TipTap Collaboration extension keeps the document in this Yjs fragment. */
export const NOTE_FRAGMENT = "default";
export const MAX_NOTE_UPDATE_BYTES = 256 * 1024;
export const MAX_NOTE_STATE_BYTES = 4 * 1024 * 1024;
/** Edits are merged into the note's stored document after this many. */
const COMPACT_EVERY = 50;
/** An automatic version is kept when edits are merged and the last version is older than this. */
const AUTO_VERSION_MS = 30 * 60_000;

const uuid = z.string().uuid();
const titleInput = z.string().trim().min(1, "Give the note a title.").max(120, "Titles can be at most 120 characters.");

export interface NoteVersionDTO {
  id: string;
  title: string;
  authorId: string | null;
  createdAt: string;
}

// ───────────────────────── Yjs helpers ─────────────────────────

type PMNode = { type: string; attrs?: Record<string, unknown>; content?: PMNode[]; text?: string; marks?: PMMark[] };
type PMMark = { type: string; attrs?: Record<string, unknown> };

function textNodes(t: Y.XmlText): PMNode[] {
  const out: PMNode[] = [];
  for (const d of t.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
    if (typeof d.insert !== "string" || !d.insert) continue;
    const marks = Object.entries(d.attributes ?? {}).map(([name, attrs]) => {
      // y-prosemirror suffixes repeatable marks with "--<hash>".
      const type = name.split("--")[0]!;
      return attrs && typeof attrs === "object" && Object.keys(attrs).length
        ? { type, attrs: attrs as Record<string, unknown> }
        : { type };
    });
    out.push(marks.length ? { type: "text", text: d.insert, marks } : { type: "text", text: d.insert });
  }
  return out;
}

function elementToJSON(el: Y.XmlElement): PMNode {
  const content: PMNode[] = [];
  for (const child of el.toArray()) {
    if (child instanceof Y.XmlText) content.push(...textNodes(child));
    else if (child instanceof Y.XmlElement) content.push(elementToJSON(child));
  }
  const attrs = el.getAttributes() as Record<string, unknown>;
  return {
    type: el.nodeName,
    ...(Object.keys(attrs).length ? { attrs } : {}),
    ...(content.length ? { content } : {}),
  };
}

/** Converts a note's Yjs document to editor (ProseMirror) JSON. */
export function noteDocToJSON(doc: Y.Doc): PMNode {
  const content = doc
    .getXmlFragment(NOTE_FRAGMENT)
    .toArray()
    .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
    .map(elementToJSON);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** Plain text of editor JSON: one line per block. */
export function noteJSONToText(node: PMNode): string {
  const lines: string[] = [];
  const walk = (n: PMNode): string => {
    if (n.type === "text") return n.text ?? "";
    if (n.type === "hardBreak") return "\n";
    const inner = (n.content ?? []).map(walk);
    const hasBlocks = (n.content ?? []).some((c) => c.type !== "text" && c.type !== "hardBreak" && c.type !== "mention");
    return hasBlocks ? inner.filter(Boolean).join("\n") : inner.join("");
  };
  for (const block of node.content ?? []) lines.push(walk(block));
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Builds a document from stored state plus pending edits. Edits that fail to apply (malformed data from a
 * misbehaving client) are skipped, so one bad edit can never make a note unreadable.
 */
function buildDoc(state: Uint8Array, updates: Uint8Array[]): Y.Doc {
  const doc = new Y.Doc({ gc: true });
  if (state.length) {
    try {
      Y.applyUpdate(doc, state);
    } catch (e) {
      console.error("[notes] stored state could not be read:", e instanceof Error ? e.message : e);
    }
  }
  for (const u of updates) {
    try {
      Y.applyUpdate(doc, u);
    } catch {
      // skip a malformed edit
    }
  }
  return doc;
}

const toBase64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

// ───────────────────────── access ─────────────────────────

function toSummary(n: Note): NoteSummaryDTO {
  const preview = n.text.replace(/\s+/g, " ").trim();
  return {
    id: n.id,
    conversationId: n.conversationId,
    title: n.title,
    preview: preview.length > 160 ? `${preview.slice(0, 159)}…` : preview,
    createdById: n.createdById,
    updatedById: n.updatedById,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

/** Loads a note in a conversation the actor belongs to (NOT_FOUND otherwise, so notes cannot be probed). */
export async function loadNote(actor: Actor, noteId: string) {
  if (!uuid.safeParse(noteId).success) throw notFound("Note not found.");
  const note = await prisma.note.findUnique({ where: { id: noteId } });
  if (!note) throw notFound("Note not found.");
  const me = await loadMembership(actor, note.conversationId);
  return { note, me };
}

const changed = (n: { conversationId: string; id: string }, deleted?: boolean) =>
  realtime().toConversation(n.conversationId, "note:changed", { conversationId: n.conversationId, noteId: n.id, deleted });

// ───────────────────────── notes ─────────────────────────

export async function listNotes(actor: Actor, conversationId: string): Promise<NoteSummaryDTO[]> {
  await loadMembership(actor, conversationId);
  const rows = await prisma.note.findMany({ where: { conversationId }, orderBy: { updatedAt: "desc" }, take: 200 });
  return rows.map(toSummary);
}

export async function createNote(actor: Actor, conversationId: string, input: unknown): Promise<NoteSummaryDTO> {
  const title = titleInput.safeParse((input as { title?: unknown } | null)?.title);
  if (!title.success) throw invalid(title.error.issues[0]?.message ?? "Invalid title.");
  const me = await loadMembership(actor, conversationId);
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  const note = await prisma.note.create({
    data: { conversationId, title: title.data, createdById: actor.userId, updatedById: actor.userId },
  });
  changed(note);
  await stampActivity(conversationId, actor.userId, (n) => `${n} created a note: ${note.title}`, {
    type: "note_created",
    noteId: note.id,
  });
  return toSummary(note);
}

export async function renameNote(actor: Actor, noteId: string, input: unknown): Promise<NoteSummaryDTO> {
  const title = titleInput.safeParse((input as { title?: unknown } | null)?.title);
  if (!title.success) throw invalid(title.error.issues[0]?.message ?? "Invalid title.");
  const { me } = await loadNote(actor, noteId);
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  const note = await prisma.note.update({ where: { id: noteId }, data: { title: title.data, updatedById: actor.userId } });
  changed(note);
  return toSummary(note);
}

export async function deleteNote(actor: Actor, noteId: string) {
  const { note, me } = await loadNote(actor, noteId);
  if (note.createdById !== actor.userId && me.role !== "ADMIN") {
    throw forbidden("Only the note's author or a channel admin can delete it.");
  }
  await prisma.note.delete({ where: { id: noteId } });
  changed(note, true);
}

/** The whole document (Yjs state, base64) for an editor that is opening the note. */
export async function getNoteState(actor: Actor, noteId: string): Promise<{ state: string; title: string }> {
  const { note } = await loadNote(actor, noteId);
  const updates = await prisma.noteUpdate.findMany({ where: { noteId }, orderBy: { id: "asc" }, select: { data: true } });
  const doc = buildDoc(
    note.state,
    updates.map((u) => u.data),
  );
  return { state: toBase64(Y.encodeStateAsUpdate(doc)), title: note.title };
}

/** Stores one edit from an editor. Returns the note's conversation so the caller can share the edit. */
export async function appendNoteUpdate(actor: Actor, noteId: string, updateBase64: unknown): Promise<{ conversationId: string }> {
  if (typeof updateBase64 !== "string" || updateBase64.length > (MAX_NOTE_UPDATE_BYTES * 4) / 3 + 4) {
    throw invalid("That edit is too large.");
  }
  const data = Buffer.from(updateBase64, "base64");
  if (!data.length) throw invalid("Empty edit.");
  try {
    Y.decodeUpdate(data);
  } catch {
    throw invalid("Invalid edit.");
  }
  const { note, me } = await loadNote(actor, noteId);
  if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  if (note.state.length > MAX_NOTE_STATE_BYTES) throw invalid("This note is too large. Start a new one.");
  await prisma.$transaction([
    prisma.noteUpdate.create({ data: { noteId, data, userId: actor.userId } }),
    prisma.note.update({ where: { id: noteId }, data: { updatedById: actor.userId } }),
  ]);
  const pending = await prisma.noteUpdate.count({ where: { noteId } });
  if (pending >= COMPACT_EVERY) {
    await compactNote(noteId).catch((e) => console.error("[notes] compaction failed:", e instanceof Error ? e.message : e));
  }
  return { conversationId: note.conversationId };
}

/**
 * Merges pending edits into the stored document, refreshes the text preview and, every so often, keeps an
 * automatic version. Serialized per note with a row lock; edits that arrive meanwhile wait for the next run.
 */
export async function compactNote(noteId: string) {
  await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "notes" WHERE "id" = ${noteId}::uuid FOR UPDATE`;
      if (!locked.length) return;
      const note = await tx.note.findUniqueOrThrow({ where: { id: noteId } });
      const updates = await tx.noteUpdate.findMany({ where: { noteId }, orderBy: { id: "asc" } });
      if (!updates.length) return;
      const doc = buildDoc(
        note.state,
        updates.map((u) => u.data),
      );
      const json = noteDocToJSON(doc);
      const text = noteJSONToText(json);
      await tx.note.update({
        where: { id: noteId },
        data: { state: Buffer.from(Y.encodeStateAsUpdate(doc)), text },
      });
      await tx.noteUpdate.deleteMany({ where: { noteId, id: { lte: updates.at(-1)!.id } } });
      const last = await tx.noteVersion.findFirst({ where: { noteId }, orderBy: { createdAt: "desc" } });
      if ((!last || Date.now() - last.createdAt.getTime() > AUTO_VERSION_MS) && text !== (last?.text ?? note.text)) {
        await tx.noteVersion.create({
          data: { noteId, title: note.title, content: json as Prisma.InputJsonValue, text, authorId: null },
        });
      }
    },
    { timeout: 30_000 },
  );
}

// ───────────────────────── versions ─────────────────────────

/** Saves the current document as a named point in its history. */
export async function saveNoteVersion(actor: Actor, noteId: string): Promise<NoteVersionDTO> {
  const { note } = await loadNote(actor, noteId);
  await compactNote(noteId);
  const fresh = await prisma.note.findUniqueOrThrow({ where: { id: noteId } });
  const json = noteDocToJSON(buildDoc(fresh.state, []));
  const v = await prisma.noteVersion.create({
    data: {
      noteId,
      title: note.title,
      content: json as Prisma.InputJsonValue,
      text: noteJSONToText(json),
      authorId: actor.userId,
    },
  });
  changed(note);
  return { id: v.id, title: v.title, authorId: v.authorId, createdAt: v.createdAt.toISOString() };
}

export async function listNoteVersions(actor: Actor, noteId: string): Promise<NoteVersionDTO[]> {
  await loadNote(actor, noteId);
  const rows = await prisma.noteVersion.findMany({
    where: { noteId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, title: true, authorId: true, createdAt: true },
  });
  return rows.map((v) => ({ ...v, createdAt: v.createdAt.toISOString() }));
}

/** One version's content (editor JSON), for viewing or restoring. */
export async function getNoteVersion(actor: Actor, noteId: string, versionId: string) {
  await loadNote(actor, noteId);
  if (!uuid.safeParse(versionId).success) throw notFound("Version not found.");
  const v = await prisma.noteVersion.findUnique({ where: { id: versionId } });
  if (!v || v.noteId !== noteId) throw notFound("Version not found.");
  return {
    id: v.id,
    title: v.title,
    authorId: v.authorId,
    createdAt: v.createdAt.toISOString(),
    content: v.content,
    text: v.text,
  };
}
