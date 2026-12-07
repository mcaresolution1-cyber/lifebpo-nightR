"use client";

import { SmilePlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface EmojiGroup {
  name: string;
  slug: string;
  emojis: { emoji: string; name: string; slug: string }[];
}

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "🙏"];
const MAX_RECENT = 24;

export const useRecentEmoji = create<{ recent: string[]; use: (e: string) => void }>()(
  persist(
    (set) => ({
      recent: [],
      use: (e) => set((s) => ({ recent: [e, ...s.recent.filter((x) => x !== e)].slice(0, MAX_RECENT) })),
    }),
    { name: "teamhub-recent-emoji" },
  ),
);

// The emoji list (~270 KB) loads only the first time a picker opens.
let groupsPromise: Promise<EmojiGroup[]> | null = null;
function loadGroups(): Promise<EmojiGroup[]> {
  groupsPromise ??= import("unicode-emoji-json/data-by-group.json").then(
    (m) => (m as unknown as { default: EmojiGroup[] }).default,
  );
  return groupsPromise;
}

const GROUP_ICON: Record<string, string> = {
  smileys_emotion: "😀",
  people_body: "👋",
  animals_nature: "🐻",
  food_drink: "🍔",
  travel_places: "✈️",
  activities: "⚽",
  objects: "💡",
  symbols: "❤️",
  flags: "🏁",
};

function EmojiGrid({ onPick }: { onPick: (emoji: string) => void }) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const recent = useRecentEmoji((s) => s.recent);

  useEffect(() => {
    let live = true;
    loadGroups().then(
      (g) => live && setGroups(g),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term || !groups) return null;
    return groups
      .flatMap((g) => g.emojis)
      .filter((e) => e.name.includes(term) || e.slug.includes(term.replace(/\s+/g, "_")))
      .slice(0, 120);
  }, [q, groups]);

  const pick = (e: string) => {
    useRecentEmoji.getState().use(e);
    onPick(e);
  };

  const cell = (e: { emoji: string; name: string }) => (
    <button
      key={e.emoji}
      type="button"
      title={e.name}
      aria-label={e.name}
      className="flex size-8 items-center justify-center rounded text-xl hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
      onClick={() => pick(e.emoji)}
    >
      {e.emoji}
    </button>
  );

  return (
    <div className="flex w-[19rem] flex-col gap-2">
      <Input autoFocus placeholder="Search emoji" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search emoji" />
      <div className="h-64 overflow-y-auto pr-1" role="listbox" aria-label="Emoji">
        {failed ? (
          <p className="p-2 text-sm text-destructive">Could not load emoji.</p>
        ) : !groups ? (
          <p className="p-2 text-sm text-muted-foreground">Loading…</p>
        ) : results ? (
          results.length ? (
            <div className="grid grid-cols-8">{results.map(cell)}</div>
          ) : (
            <p className="p-2 text-sm text-muted-foreground">No emoji found.</p>
          )
        ) : (
          <>
            {recent.length ? (
              <section>
                <h4 className="sticky top-0 bg-popover py-1 text-xs font-medium text-muted-foreground">Recently used</h4>
                <div className="grid grid-cols-8">{recent.map((e) => cell({ emoji: e, name: e }))}</div>
              </section>
            ) : null}
            {groups.map((g) => (
              <section key={g.slug} id={`emoji-${g.slug}`}>
                <h4 className="sticky top-0 bg-popover py-1 text-xs font-medium text-muted-foreground">
                  {GROUP_ICON[g.slug] ?? ""} {g.name}
                </h4>
                <div className="grid grid-cols-8">{g.emojis.map(cell)}</div>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** Emoji picker in a popover. `trigger` defaults to a smiley button. */
export function EmojiPicker({
  onPick,
  label = "Add emoji",
  trigger,
  align = "end",
  className,
}: {
  onPick: (emoji: string) => void;
  label?: string;
  trigger?: ReactNode;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            aria-label={label}
            title={label}
            className={cn("rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground", className)}
          >
            <SmilePlusIcon className="size-4" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align={align} className="p-2" onCloseAutoFocus={(e) => e.preventDefault()}>
        {open ? (
          <EmojiGrid
            onPick={(e) => {
              onPick(e);
              setOpen(false);
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
