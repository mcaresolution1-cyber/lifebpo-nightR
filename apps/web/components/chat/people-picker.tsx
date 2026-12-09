"use client";

import { CheckIcon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { ShellMember } from "@/components/shell/types";
import { UserAvatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { PresenceDot } from "./presence-dot";

/** Searchable multi-select list of workspace members. */
export function PeoplePicker({
  members,
  selected,
  onChange,
  exclude = [],
  autoFocus,
  label = "Search people",
}: {
  members: ShellMember[];
  selected: string[];
  onChange: (ids: string[]) => void;
  exclude?: string[];
  autoFocus?: boolean;
  label?: string;
}) {
  const [query, setQuery] = useState("");
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members
      .filter((m) => !exclude.includes(m.userId))
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          m.jobTags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, 100);
  }, [members, exclude, query]);
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="grid gap-2">
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 start-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={label}
          aria-label={label}
          className="ps-8"
          autoFocus={autoFocus}
        />
      </div>
      {selected.length ? (
        <p className="text-xs text-muted-foreground">
          Selected: {selected.map((id) => members.find((m) => m.userId === id)?.name ?? "Unknown").join(", ")}
        </p>
      ) : null}
      <ul role="listbox" aria-multiselectable="true" aria-label="People" className="max-h-64 overflow-y-auto rounded-md border">
        {list.map((m) => {
          const on = selected.includes(m.userId);
          return (
            <li key={m.userId} role="option" aria-selected={on}>
              <button
                type="button"
                onClick={() => toggle(m.userId)}
                className={cn("flex w-full items-center gap-3 px-3 py-2 text-start text-sm hover:bg-accent", on && "bg-accent")}
              >
                <span className="relative">
                  <UserAvatar name={m.name} image={m.image} className="size-7" />
                  <PresenceDot userId={m.userId} overlay />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{m.email}</span>
                </span>
                {on ? <CheckIcon className="size-4 text-primary" aria-hidden /> : null}
              </button>
            </li>
          );
        })}
        {list.length === 0 ? <li className="px-3 py-4 text-center text-sm text-muted-foreground">No one matches.</li> : null}
      </ul>
    </div>
  );
}
