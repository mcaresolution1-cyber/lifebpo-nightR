"use client";

import type { AttachmentDTO } from "@teamhub/core/realtime-types";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export const fileUrl = (slug: string, id: string, opts: { thumb?: boolean; download?: boolean } = {}) =>
  `/api/w/${slug}/files/${id}${opts.thumb ? "?variant=thumb" : opts.download ? "?download=1" : ""}`;

export const isOpenable = (a: AttachmentDTO) => a.status === "CLEAN" || a.status === "SKIPPED";

/** Inline preview only for images the worker has checked and measured. */
export const isPreviewableImage = (a: AttachmentDTO) => isOpenable(a) && IMAGE_TYPES.includes(a.mime) && a.width !== null;

export interface UploadHandle {
  promise: Promise<AttachmentDTO>;
  abort: () => void;
}

/**
 * Streams one file to the server as the raw request body. XHR (not fetch) so progress can be shown.
 * The x-file-name header is required by the server; it also keeps this request out of reach of plain HTML forms.
 */
export function uploadFile(
  slug: string,
  conversationId: string,
  file: File,
  onProgress: (fraction: number) => void,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<AttachmentDTO>((resolve, reject) => {
    xhr.open("POST", `/api/w/${slug}/conversations/${conversationId}/uploads`);
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name || "pasted-file"));
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      const data = xhr.response as (AttachmentDTO & { error?: string }) | null;
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
      else reject(new Error(data?.error ?? (xhr.status === 413 ? "The file is too large." : "Upload failed.")));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

export function discardUploaded(slug: string, id: string) {
  void fetch(`/api/w/${slug}/uploads/${id}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => {});
}
