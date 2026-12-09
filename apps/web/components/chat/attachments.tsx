"use client";

import type { AttachmentDTO } from "@teamhub/core/realtime-types";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileVideoIcon,
  LoaderIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useState } from "react";
import { useRestrictions } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { fileUrl, isOpenable, isPreviewableImage } from "@/lib/chat/uploads";
import { cn } from "@/lib/utils";
import { fileSize } from "./format";

export function FileTypeIcon({ mime, className }: { mime: string; className?: string }) {
  const props = { className, "aria-hidden": true };
  if (mime.startsWith("video/")) return <FileVideoIcon {...props} />;
  if (mime.startsWith("audio/")) return <FileAudioIcon {...props} />;
  if (mime.includes("zip") || mime.includes("compressed") || mime.includes("tar")) return <FileArchiveIcon {...props} />;
  if (mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return <FileSpreadsheetIcon {...props} />;
  if (mime.startsWith("text/") || mime.includes("pdf") || mime.includes("word") || mime.includes("document"))
    return <FileTextIcon {...props} />;
  return <FileIcon {...props} />;
}

export function ScanBadge({ a }: { a: AttachmentDTO }) {
  if (a.status === "PENDING")
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
        <LoaderIcon className="size-3 animate-spin" aria-hidden /> Checking file…
      </span>
    );
  if (a.status === "INFECTED")
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-destructive">
        <ShieldAlertIcon className="size-3" aria-hidden /> Blocked: failed the virus scan
      </span>
    );
  if (a.status === "FAILED")
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-destructive">
        <ShieldAlertIcon className="size-3" aria-hidden /> Could not be checked; unavailable
      </span>
    );
  return null;
}

/** A non-image file (or an image still being checked) as a card with a download button. */
export function FileCard({ a, onRemove, progress }: { a: AttachmentDTO; onRemove?: () => void; progress?: number }) {
  const { slug } = useChat();
  const restricted = useRestrictions(a.conversationId).download;
  const open = isOpenable(a) && !restricted;
  return (
    <div
      className="flex w-64 max-w-full items-center gap-3 rounded-lg border bg-background p-2 text-start"
      data-testid="attachment"
    >
      <FileTypeIcon mime={a.mime} className="size-8 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={a.name}>
          {a.name}
        </p>
        <p className="text-[11px] text-muted-foreground">{fileSize(a.size)}</p>
        <ScanBadge a={a} />
        {progress !== undefined && progress < 1 ? (
          <div
            className="mt-1 h-1 overflow-hidden rounded bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(progress * 100)}
          >
            <div className="h-full bg-primary transition-all" style={{ width: `${progress * 100}%` }} />
          </div>
        ) : null}
      </div>
      {open && !onRemove ? (
        <a
          href={fileUrl(slug, a.id, { download: true })}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={`Download ${a.name}`}
          title="Download"
        >
          <DownloadIcon className="size-4" />
        </a>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={`Remove ${a.name}`}
        >
          <XIcon className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

function ImageThumb({ a, onOpen, size = "md" }: { a: AttachmentDTO; onOpen: () => void; size?: "sm" | "md" }) {
  const { slug } = useChat();
  const w = a.width ?? 320;
  const h = a.height ?? 240;
  const max = size === "sm" ? 120 : 320;
  const scale = Math.min(1, max / Math.max(w, h));
  return (
    <button
      type="button"
      onClick={onOpen}
      className="overflow-hidden rounded-lg border bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`Open image ${a.name}`}
      data-testid="attachment-image"
    >
      {/* Served by our access-checked route; next/image would need a loader for authenticated files. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={fileUrl(slug, a.id, { thumb: a.hasThumb })}
        alt={a.name}
        width={Math.round(w * scale)}
        height={Math.round(h * scale)}
        loading="lazy"
        className="block object-cover"
      />
    </button>
  );
}

/** Full-screen image viewer with keyboard navigation between the images of one message. */
export function Lightbox({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: AttachmentDTO[];
  index: number | null;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const { slug } = useChat();
  const a = index !== null ? images[index] : undefined;
  const restricted = useRestrictions(images[0]?.conversationId).download;
  const go = (d: number) => {
    if (index === null || images.length < 2) return;
    onIndex((index + d + images.length) % images.length);
  };
  return (
    <DialogPrimitive.Root open={Boolean(a)} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <DialogPrimitive.Content
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
          onKeyDown={(e) => {
            // Arrow keys follow reading direction: "back" points right in right-to-left languages.
            const back = document.documentElement.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") go(e.key === back ? -1 : 1);
          }}
        >
          {a ? (
            <>
              <div className="flex items-center gap-3 p-3">
                <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">Image preview</DialogPrimitive.Description>
                <span className="text-xs text-white/70">
                  {images.length > 1 ? `${(index ?? 0) + 1} / ${images.length} · ` : ""}
                  {fileSize(a.size)}
                </span>
                {restricted ? null : (
                  <a
                    href={fileUrl(slug, a.id, { download: true })}
                    className="rounded-md p-2 hover:bg-white/10"
                    aria-label="Download"
                    title="Download"
                  >
                    <DownloadIcon className="size-5" />
                  </a>
                )}
                <DialogPrimitive.Close className="rounded-md p-2 hover:bg-white/10" aria-label="Close">
                  <XIcon className="size-5" />
                </DialogPrimitive.Close>
              </div>
              <div className="relative flex min-h-0 flex-1 items-center justify-center p-4" onClick={onClose}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={fileUrl(slug, a.id)}
                  alt={a.name}
                  className="max-h-full max-w-full object-contain"
                  onClick={(e) => e.stopPropagation()}
                />
                {images.length > 1 ? (
                  <>
                    <button
                      type="button"
                      aria-label="Previous image"
                      className="absolute start-3 rounded-full bg-black/50 p-2 hover:bg-black/70"
                      onClick={(e) => {
                        e.stopPropagation();
                        go(-1);
                      }}
                    >
                      <ChevronLeftIcon className="size-6 rtl:-scale-x-100" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next image"
                      className="absolute end-3 rounded-full bg-black/50 p-2 hover:bg-black/70"
                      onClick={(e) => {
                        e.stopPropagation();
                        go(1);
                      }}
                    >
                      <ChevronRightIcon className="size-6 rtl:-scale-x-100" />
                    </button>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Attachments under a message: image previews (click for the lightbox) and file cards. */
export function AttachmentList({ attachments, className }: { attachments: AttachmentDTO[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!attachments.length) return null;
  const images = attachments.filter(isPreviewableImage);
  const files = attachments.filter((a) => !isPreviewableImage(a));
  return (
    <div className={cn("mt-1 flex flex-col gap-2", className)}>
      {images.length ? (
        <div className="flex flex-wrap gap-2">
          {images.map((a, i) => (
            <ImageThumb key={a.id} a={a} size={images.length > 1 ? "sm" : "md"} onOpen={() => setOpen(i)} />
          ))}
        </div>
      ) : null}
      {files.length ? (
        <div className="flex flex-wrap gap-2">
          {files.map((a) => (
            <FileCard key={a.id} a={a} />
          ))}
        </div>
      ) : null}
      <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
    </div>
  );
}
