"use client";

import { api, ApiError } from "@/lib/chat/api-client";

/**
 * CRM requests. When the CRM locks (idle timeout, revoked, another device), the server answers 403 CRM_LOCKED and
 * the page reloads into the unlock screen.
 */
export async function crmApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  try {
    return await api<T>(path, init);
  } catch (e) {
    if (e instanceof ApiError && e.message === "CRM_LOCKED") {
      window.location.reload();
      throw new ApiError("The CRM is locked. Enter your PIN to continue.", 403);
    }
    throw e;
  }
}

/** POST that returns a file (CSV export) and saves it. */
export async function crmDownload(path: string, body: unknown, fallbackName: string) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (data.error === "CRM_LOCKED") window.location.reload();
    throw new ApiError(data.error ?? "Download failed.", res.status);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
