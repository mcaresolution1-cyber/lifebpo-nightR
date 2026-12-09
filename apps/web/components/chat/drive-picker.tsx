"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { DrivePickerConfig } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";

/* Minimal typings for the parts of Google's picker and sign-in libraries used here. */
interface PickerDoc {
  name?: string;
  url?: string;
}
interface PickerResponse {
  action: string;
  docs?: PickerDoc[];
}
interface PickerBuilder {
  addView(view: unknown): PickerBuilder;
  enableFeature(f: unknown): PickerBuilder;
  setOAuthToken(t: string): PickerBuilder;
  setDeveloperKey(k: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setCallback(cb: (r: PickerResponse) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void };
}
interface GoogleGlobal {
  picker: {
    PickerBuilder: new () => PickerBuilder;
    DocsView: new () => { setIncludeFolders(v: boolean): unknown };
    Feature: { MULTISELECT_ENABLED: unknown };
    Action: { PICKED: string };
  };
  accounts: {
    oauth2: {
      initTokenClient(c: {
        client_id: string;
        scope: string;
        callback: (r: { access_token?: string; error?: string }) => void;
      }): { requestAccessToken(): void };
    };
  };
}
declare global {
  interface Window {
    gapi?: { load(lib: string, cb: () => void): void };
    google?: GoogleGlobal;
  }
}

const loaded = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = loaded.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        loaded.delete(src);
        reject(new Error("Could not load Google Drive."));
      };
      document.head.appendChild(el);
    });
    loaded.set(src, p);
  }
  return p;
}

let token: { value: string; expires: number } | null = null;

/**
 * Lets people pick files from their Google Drive and share links to them. Access is per file
 * (drive.file scope) and stays in the browser; TeamHub stores only the links that are sent.
 */
export function DrivePickerButton({
  config,
  onPick,
}: {
  config: DrivePickerConfig;
  onPick: (links: { name: string; url: string }[]) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);

  const open = async () => {
    setBusy(true);
    try {
      await Promise.all([loadScript("https://apis.google.com/js/api.js"), loadScript("https://accounts.google.com/gsi/client")]);
      await new Promise<void>((r) => window.gapi!.load("picker", r));
      const g = window.google!;
      const access =
        token && token.expires > Date.now()
          ? token.value
          : await new Promise<string>((resolve, reject) => {
              g.accounts.oauth2
                .initTokenClient({
                  client_id: config.clientId,
                  scope: "https://www.googleapis.com/auth/drive.file",
                  callback: (r) =>
                    r.access_token ? resolve(r.access_token) : reject(new Error(r.error ?? "Access was not given.")),
                })
                .requestAccessToken();
            });
      token = { value: access, expires: Date.now() + 50 * 60_000 };
      const view = new g.picker.DocsView();
      view.setIncludeFolders(true);
      new g.picker.PickerBuilder()
        .addView(view)
        .enableFeature(g.picker.Feature.MULTISELECT_ENABLED)
        .setOAuthToken(access)
        .setDeveloperKey(config.apiKey)
        .setAppId(config.appId)
        .setCallback((r) => {
          if (r.action !== g.picker.Action.PICKED) return;
          const links = (r.docs ?? []).flatMap((d) => (d.url ? [{ name: d.name ?? d.url, url: d.url }] : []));
          if (links.length) onPick(links);
        })
        .build()
        .setVisible(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not open Google Drive."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      aria-label={t("Share from Google Drive")}
      title={t("Share from Google Drive")}
      disabled={busy}
      className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
      onClick={() => void open()}
    >
      {/* Generic cloud-folder glyph (not Google's logo). */}
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <path d="M12 11v5m-2.5-2.5L12 16l2.5-2.5" />
      </svg>
    </button>
  );
}
