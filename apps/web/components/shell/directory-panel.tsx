"use client";

import { ROLE_LABEL } from "@teamhub/core/permissions";
import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquareIcon, SearchIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { StatusBadge } from "@/components/chat/custom-status";
import { PRESENCE_LABEL, PresenceDot, usePresenceOf } from "@/components/chat/presence-dot";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { RolePill } from "@/components/ui/status";
import { SearchXIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { ShellMember } from "./types";
import { useT } from "@/lib/i18n/client";

export function MemberList({ members, autoFocus = false }: { members: ShellMember[]; autoFocus?: boolean }) {
  const t = useT();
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
          className="pointer-events-none absolute top-1/2 start-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Search name, email, role or title")}
          aria-label={t("Search people")}
          className="ps-8"
          autoFocus={autoFocus}
        />
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {t("{n} of {total} people", { n: filtered.length, total: members.length })}
      </p>
      <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
        {filtered.map((m) => (
          <MemberRow key={m.userId} m={m} />
        ))}
        {filtered.length === 0 ? (
          <li className="px-2 py-2">
            <EmptyState compact icon={SearchXIcon} title={t("No one matches.")} />
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function MemberRow({ m }: { m: ShellMember }) {
  const t = useT();
  const { slug, myId } = useChat();
  const router = useRouter();
  const qc = useQueryClient();
  const presence = usePresenceOf(m.userId);
  const [busy, setBusy] = useState(false);

  async function message() {
    setBusy(true);
    try {
      const conv = await api<ConversationSummaryDTO>(`/api/w/${slug}/conversations`, {
        method: "POST",
        body: { type: "direct", userIds: m.userId === myId ? [] : [m.userId] },
      });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      router.push(`/w/${slug}/c/${conv.id}`);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : t("Could not open the chat."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-primary/7">
      <span className="relative">
        <UserAvatar name={m.name} image={m.image} />
        <PresenceDot userId={m.userId} overlay />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-sm font-medium">
          <span className="truncate">{m.name}</span>
          <StatusBadge userId={m.userId} withText />
        </p>
        <p className="truncate text-xs text-muted-foreground">
          <span className="sr-only">{t(PRESENCE_LABEL[presence])} · </span>
          {m.email}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1">
        <RolePill role={m.role}>{t(ROLE_LABEL[m.role])}</RolePill>
        {m.jobTags[0] ? <span className="text-[11px] text-muted-foreground">{m.jobTags.join(", ")}</span> : null}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label={t("Message {name}", { name: m.name })} onClick={message} disabled={busy}>
        <MessageSquareIcon />
      </Button>
    </li>
  );
}
