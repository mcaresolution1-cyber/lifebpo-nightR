import { randomUUID } from "node:crypto";
import path from "node:path";
import { pipeline, type Readable, Transform } from "node:stream";
import { type Prisma, prisma, type ScanStatus } from "@teamhub/db";
import { z } from "zod";
import { type Actor } from "../context";
import { loadMembership } from "../conversations";
import { forbidden, invalid, notFound } from "../errors";
import { realtime } from "../events";
import { toAttachmentDTO } from "../message-dto";
import { assertCanPost, publishMessageUpdate } from "../messages";
import type { AttachmentDTO } from "../realtime-types";
import { fileJobQueue, maxUploadBytes, scanningEnabled } from "./jobs";
import { getStorage } from "./storage";

/** Images the browser may display inline. Everything else downloads as a file. */
export const INLINE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export class UploadTooLargeError extends Error {}

/** Cleans a user-supplied file name: no paths, no control characters, at most 200 characters. */
export function cleanFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/"));
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|]/g, "").trim();
  return (cleaned || "file").slice(0, 200);
}

function cleanMime(mime: string | null | undefined): string {
  const m = (mime ?? "").toLowerCase().split(";")[0]!.trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(m) && m.length <= 100 ? m : "application/octet-stream";
}

/** Counts bytes as they pass and fails the stream once the limit is crossed. */
function byteLimit(limit: number) {
  let total = 0;
  const t = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      total += chunk.length;
      if (total > limit) cb(new UploadTooLargeError());
      else cb(null, chunk);
    },
  });
  return { stream: t, size: () => total };
}

/**
 * Stores an upload for a conversation. The file is not visible to anyone else until it is sent in a
 * message, and nobody can open it until the worker has scanned it (unless scanning is turned off).
 */
export async function uploadAttachment(
  actor: Actor,
  input: { conversationId: string; name: string; mime: string | null; body: Readable },
): Promise<AttachmentDTO> {
  const storage = getStorage();
  if (!storage) throw invalid("File uploads are not set up on this server.");
  const me = await loadMembership(actor, input.conversationId);
  assertCanPost(actor, me);
  const scanning = scanningEnabled();
  const queue = fileJobQueue();
  if (scanning && !queue) throw invalid("File scanning is not available right now. Try again later.");

  const limit = maxUploadBytes();
  const id = randomUUID();
  const storageKey = `${actor.workspaceId}/${input.conversationId}/${id}`;
  const counter = byteLimit(limit);
  const mime = cleanMime(input.mime);
  try {
    // pipeline() forwards errors in both directions (size limit, client abort) and consumes them here;
    // storage.put sees the same error through the counted stream.
    const counted = pipeline(input.body, counter.stream, () => {});
    await storage.put(storageKey, counted, mime);
  } catch (e) {
    await storage.delete(storageKey).catch(() => {});
    if (e instanceof UploadTooLargeError) throw invalid(`Files can be at most ${Math.round(limit / 1024 / 1024)} MB.`);
    throw e;
  }
  if (counter.size() === 0) {
    await storage.delete(storageKey).catch(() => {});
    throw invalid("The file is empty.");
  }
  const row = await prisma.attachment.create({
    data: {
      id,
      conversationId: input.conversationId,
      uploaderId: actor.userId,
      storageKey,
      name: cleanFileName(input.name),
      mime,
      size: counter.size(),
      scanStatus: scanning ? "PENDING" : "SKIPPED",
    },
  });
  // Thumbnails and image sizes come from the worker; without one, images show at their original size.
  if (queue) await queue.processAttachment(row.id);
  return toAttachmentDTO(row);
}

/** Removes an upload that has not been sent yet (the × on a pending file in the composer). */
export async function discardUpload(actor: Actor, attachmentId: string) {
  if (!z.string().uuid().safeParse(attachmentId).success) throw notFound("File not found.");
  const row = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (!row || row.uploaderId !== actor.userId || row.messageId) throw notFound("File not found.");
  await prisma.attachment.delete({ where: { id: row.id } });
  await getStorage()
    ?.delete(row.storageKey)
    .catch(() => {});
}

/**
 * Opens a file for download after checking access: members of the conversation only (the uploader
 * only, before it is sent), never while it is being scanned or after it was found infected.
 */
export async function openAttachment(
  actor: Actor,
  attachmentId: string,
  variant: "original" | "thumb" = "original",
  opts: { download?: boolean } = {},
) {
  if (!z.string().uuid().safeParse(attachmentId).success) throw notFound("File not found.");
  const row = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: { message: { select: { deletedAt: true } } },
  });
  if (!row) throw notFound("File not found.");
  const me = await loadMembership(actor, row.conversationId);
  if (!row.messageId && row.uploaderId !== actor.userId) throw notFound("File not found.");
  const restricted = me.conversation.restrictDownload;
  if (row.message?.deletedAt) throw notFound("File not found.");
  if (row.scanStatus === "PENDING") throw invalid("This file is still being checked for viruses.");
  if (row.scanStatus === "INFECTED") throw forbidden("This file was blocked because it contains a virus.");
  if (row.scanStatus === "FAILED") throw invalid("This file could not be checked for viruses, so it cannot be opened.");
  const storage = getStorage();
  if (!storage) throw invalid("File storage is not set up on this server.");
  if (variant === "thumb") {
    if (!row.thumbKey) throw notFound("No preview for this file.");
    const obj = await storage.get(row.thumbKey);
    return { ...obj, mime: "image/webp", name: row.name, inline: true };
  }
  // Inline only for real images (the worker confirmed the format and set the size).
  const inline = INLINE_IMAGE_TYPES.includes(row.mime) && row.width !== null;
  // Channels with downloads turned off still show image previews, but hand out no files.
  if (restricted && (opts.download || !inline)) throw forbidden("Downloads are turned off in this channel.");
  const obj = await storage.get(row.storageKey);
  return { ...obj, mime: inline ? row.mime : "application/octet-stream", name: row.name, inline };
}

export type FileKind = "all" | "images" | "documents" | "media" | "other";

const KIND_FILTER: Record<Exclude<FileKind, "all">, Prisma.AttachmentWhereInput> = {
  images: { mime: { startsWith: "image/" } },
  media: { OR: [{ mime: { startsWith: "video/" } }, { mime: { startsWith: "audio/" } }] },
  documents: {
    OR: [
      { mime: "application/pdf" },
      { mime: { startsWith: "text/" } },
      { mime: { contains: "officedocument" } },
      { mime: { contains: "msword" } },
      { mime: { contains: "ms-excel" } },
      { mime: { contains: "ms-powerpoint" } },
      { mime: { contains: "opendocument" } },
      { mime: "application/rtf" },
    ],
  },
  other: {
    NOT: [
      { mime: { startsWith: "image/" } },
      { mime: { startsWith: "video/" } },
      { mime: { startsWith: "audio/" } },
      { mime: "application/pdf" },
      { mime: { startsWith: "text/" } },
    ],
  },
};

export interface FileListItem {
  attachment: AttachmentDTO;
  messageId: string;
  senderId: string | null;
  conversation: { id: string; kind: string; name: string | null };
  pinned: boolean;
}

/**
 * Files shared in conversations I belong to (one conversation, or all of them), newest first.
 * `pinned` limits to files on pinned messages.
 */
export async function listFiles(
  actor: Actor,
  opts: { conversationId?: string; kind?: FileKind; q?: string; pinned?: boolean; before?: string; limit?: number } = {},
): Promise<{ items: FileListItem[]; nextCursor: string | null }> {
  if (opts.conversationId) await loadMembership(actor, opts.conversationId);
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const q = opts.q?.trim().slice(0, 100);
  const before = opts.before && z.string().uuid().safeParse(opts.before).success ? opts.before : undefined;
  const where: Prisma.AttachmentWhereInput = {
    ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
    conversation: { workspaceId: actor.workspaceId, members: { some: { userId: actor.userId } } },
    message: { deletedAt: null, ...(opts.pinned ? { pin: { isNot: null } } : {}) },
    scanStatus: { not: "INFECTED" },
    ...(opts.kind && opts.kind !== "all" ? KIND_FILTER[opts.kind] : {}),
    ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
    ...(before ? { id: { lt: before } } : {}),
  };
  const rows = await prisma.attachment.findMany({
    where,
    include: {
      message: { select: { id: true, senderId: true, pin: { select: { messageId: true } } } },
      conversation: { select: { id: true, kind: true, name: true } },
    },
    orderBy: { id: "desc" }, // uuid v7: time ordered
    take: limit + 1,
  });
  const items = rows.slice(0, limit).map((r) => ({
    attachment: toAttachmentDTO(r),
    messageId: r.message!.id,
    senderId: r.message!.senderId,
    conversation: r.conversation,
    pinned: r.message!.pin !== null,
  }));
  return { items, nextCursor: rows.length > limit ? (items[items.length - 1]?.attachment.id ?? null) : null };
}

/** Called by the worker once a file has been processed. Pushes the new state to whoever can see it. */
export async function recordAttachmentResult(
  attachmentId: string,
  result: { status: ScanStatus; width?: number | null; height?: number | null; thumbKey?: string | null; mime?: string },
) {
  const row = await prisma.attachment.update({
    where: { id: attachmentId },
    data: {
      scanStatus: result.status,
      scannedAt: result.status === "SKIPPED" ? null : new Date(),
      width: result.width ?? null,
      height: result.height ?? null,
      thumbKey: result.thumbKey ?? null,
      ...(result.mime ? { mime: result.mime } : {}),
    },
  });
  if (row.messageId) await publishMessageUpdate(row.messageId);
  else realtime().toUsers([row.uploaderId], "attachment:updated", toAttachmentDTO(row));
  return row;
}
