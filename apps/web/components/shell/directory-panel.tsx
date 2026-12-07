"use client";

import { ROLE_LABEL } from "@teamhub/core/permissions";
import { SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { UserAvatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type { ShellMember } from "./types";

export function MemberList({ members, autoFocus = false }: { members: ShellMember[]; autoFocus?: boolean }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.jobTags.some((t) => t.toLowerCase().includes(q)) ||
        ROLE_LABEL[m.role].toLowerCase().includes(q),
    );
  }, [members, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email, role or title"
          aria-label="Search people"
          className="pl-8"
          autoFocus={autoFocus}
        />
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {filtered.length} of {members.length} people
      </p>
      <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {filtered.map((m) => (
          <li key={m.userId} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-accent">
            <UserAvatar name={m.name} image={m.image} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{m.name}</p>
              <p className="truncate text-xs text-muted-foreground">{m.email}</p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant={m.role === "OWNER" || m.role === "ADMIN" ? "default" : "secondary"}>{ROLE_LABEL[m.role]}</Badge>
              {m.jobTags[0] ? <span className="text-[11px] text-muted-foreground">{m.jobTags.join(", ")}</span> : null}
            </div>
          </li>
        ))}
        {filtered.length === 0 ? <li className="px-2 py-6 text-center text-sm text-muted-foreground">No one matches.</li> : null}
      </ul>
    </div>
  );
}
