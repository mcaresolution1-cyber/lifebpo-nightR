"use client";

import { create } from "zustand";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";

export const useShortcutsHelp = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Every shortcut listed here is implemented: by the app shell, the composer, or the editor's formatting keys. */
const GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: msg("Navigation"),
    items: [
      { keys: ["Mod", "K"], label: msg("Start a chat or jump to someone") },
      { keys: ["Mod", "Shift", "F"], label: msg("Search messages") },
      { keys: ["Alt", "↑"], label: msg("Previous chat") },
      { keys: ["Alt", "↓"], label: msg("Next chat") },
      { keys: ["Alt", "Shift", "↓"], label: msg("Next unread chat") },
      { keys: ["Mod", "/"], label: msg("Show keyboard shortcuts") },
      { keys: ["?"], label: msg("Show keyboard shortcuts (outside text boxes)") },
      { keys: ["Esc"], label: msg("Close a dialog, menu or panel") },
    ],
  },
  {
    title: msg("Writing messages"),
    items: [
      { keys: ["Enter"], label: msg("Send") },
      { keys: ["Shift", "Enter"], label: msg("New line") },
      { keys: ["Mod", "Enter"], label: msg("Send, even inside a list or code block") },
      { keys: ["@"], label: msg("Mention someone") },
      { keys: ["Mod", "B"], label: msg("Bold") },
      { keys: ["Mod", "I"], label: msg("Italic") },
      { keys: ["Mod", "U"], label: msg("Underline") },
      { keys: ["Mod", "Shift", "S"], label: msg("Strikethrough") },
      { keys: ["Mod", "E"], label: msg("Inline code") },
      { keys: ["Mod", "Alt", "C"], label: msg("Code block") },
      { keys: ["Mod", "Shift", "B"], label: msg("Quote") },
      { keys: ["Mod", "Shift", "8"], label: msg("Bulleted list") },
      { keys: ["Mod", "Shift", "7"], label: msg("Numbered list") },
    ],
  },
  {
    title: msg("Images"),
    items: [{ keys: ["←", "→"], label: msg("Previous or next image (follows reading direction)") }],
  },
];

export function ShortcutsDialog() {
  const t = useT();
  const open = useShortcutsHelp((s) => s.open);
  const setOpen = useShortcutsHelp((s) => s.setOpen);
  const mod = isMac() ? "⌘" : "Ctrl";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Keyboard shortcuts")}</DialogTitle>
          <DialogDescription>{t("Press {keys} anywhere to open this list.", { keys: `${mod} /` })}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title} aria-labelledby={`sc-${g.title}`}>
              <h3 id={`sc-${g.title}`} className="mb-2 text-sm font-semibold">
                {t(g.title)}
              </h3>
              <dl className="grid gap-1.5 text-sm">
                {g.items.map((i) => (
                  <div key={i.label} className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t(i.label)}</dt>
                    <dd className="flex shrink-0 gap-1" dir="ltr">
                      {i.keys.map((k) => (
                        <kbd key={k} className="rounded border bg-muted px-1.5 py-0.5 font-sans text-xs">
                          {k === "Mod" ? mod : k}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** True when the key press is meant for a text field. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}
