import { Readable } from "node:stream";
import { type ObjectStorage, recordAttachmentResult } from "@teamhub/core";
import { prisma, type ScanStatus } from "@teamhub/db";
import sharp from "sharp";
import type { VirusScanner } from "./clamd";

const THUMB_SIZE = 480;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const IMAGE_FORMATS: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

async function readAll(storage: ObjectStorage, key: string, max: number): Promise<Buffer | null> {
  const { body, size } = await storage.get(key);
  if (size > max) {
    body.destroy();
    return null;
  }
  const chunks: Buffer[] = [];
  for await (const c of body) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** Reads the real format and size of an image and writes a WebP thumbnail. Non-images return null. */
export async function makeThumbnail(input: Buffer) {
  try {
    const image = sharp(input, { animated: false, limitInputPixels: 100_000_000 });
    const meta = await image.metadata();
    const mime = meta.format ? IMAGE_FORMATS[meta.format] : undefined;
    if (!mime || !meta.width || !meta.height) return null;
    const thumb = await image
      .rotate() // respect EXIF orientation
      .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    const rotated = (meta.orientation ?? 1) >= 5; // 90° / 270° orientations swap width and height
    return { mime, width: rotated ? meta.height : meta.width, height: rotated ? meta.width : meta.height, thumb };
  } catch {
    return null; // not an image sharp can read: it stays a plain download
  }
}

/**
 * Processes one upload: virus scan (if enabled), then image size and thumbnail.
 * Infected files are deleted from storage and stay blocked. Throws on transient errors so the job retries.
 */
export async function processAttachment(attachmentId: string, deps: { storage: ObjectStorage; scanner: VirusScanner | null }) {
  const row = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (!row) return "missing";
  if (row.scanStatus === "INFECTED" || row.scanStatus === "CLEAN" || row.scanStatus === "FAILED") return "done";
  if (row.scanStatus === "SKIPPED" && row.scannedAt) return "done";

  let status: ScanStatus = row.scanStatus; // PENDING (scan) or SKIPPED (scanning turned off)
  if (status === "PENDING") {
    if (!deps.scanner) throw new Error("A file is waiting for a virus scan but no scanner is configured (CLAMAV_HOST).");
    const { body } = await deps.storage.get(row.storageKey);
    const result = await deps.scanner.scan(body);
    if (!result.clean) {
      await deps.storage.delete(row.storageKey).catch(() => {});
      await recordAttachmentResult(row.id, { status: "INFECTED" });
      console.warn(`[worker] blocked ${row.id}: ${result.signature}`);
      return "infected";
    }
    status = "CLEAN";
  }

  let image: Awaited<ReturnType<typeof makeThumbnail>> = null;
  if (row.mime.startsWith("image/")) {
    const data = await readAll(deps.storage, row.storageKey, MAX_IMAGE_BYTES);
    if (data) image = await makeThumbnail(data);
  }
  let thumbKey: string | null = null;
  if (image) {
    thumbKey = `${row.storageKey}.thumb.webp`;
    await deps.storage.put(thumbKey, Readable.from([image.thumb]), "image/webp");
  }
  await recordAttachmentResult(row.id, {
    status,
    width: image?.width ?? null,
    height: image?.height ?? null,
    thumbKey,
    ...(image ? { mime: image.mime } : {}),
  });
  // Mark SKIPPED files as processed so a duplicate job does nothing.
  if (status === "SKIPPED") await prisma.attachment.update({ where: { id: row.id }, data: { scannedAt: new Date() } });
  return status === "CLEAN" ? "clean" : "processed";
}

/** After the last retry: the file could not be checked, so it stays blocked. */
export async function markFailed(attachmentId: string) {
  const row = await prisma.attachment.findUnique({ where: { id: attachmentId } });
  if (row?.scanStatus === "PENDING") await recordAttachmentResult(attachmentId, { status: "FAILED" });
}
