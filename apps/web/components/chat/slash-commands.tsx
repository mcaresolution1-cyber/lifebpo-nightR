"use client";

import { useQuery } from "@tanstack/react-query";
import { EyeOffIcon, XIcon } from "lucide-react";
import { api } from "@/lib/chat/api-client";
import { useT } from "@/lib/i18n/client";

export interface SlashCommandInfo {
  command: string;
  usage: string;
  description: string;
}

/** "/word…" at the start of a message is a command; "//" or "/ " is sent as text. */
export const COMMAND_RE = /^\/[a-zA-Z][\w-]*(?:\s|$)/;

export function useSlashCommands(slug: string, enabled: boolean) {
  return useQuery({
    queryKey: ["commands", slug],
    queryFn: () => api<SlashCommandInfo[]>(`/api/w/${slug}/commands`),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function runCommand(slug: string, body: { conversationId: string; text: string; threadId?: string }) {
  return api<{ ephemeral: string | null; messageId: string | null }>(`/api/w/${slug}/commands`, { method: "POST", body });
}

/** Suggestions while the message is "/" plus the start of a command name. */
export function CommandSuggestions({
  commands,
  prefix,
  onPick,
}: {
  commands: SlashCommandInfo[];
  prefix: string;
  onPick: (command: string) => void;
}) {
  const t = useT();
  const matches = commands.filter((c) => c.command.startsWith(prefix.toLowerCase())).slice(0, 8);
  if (!matches.length) return null;
  return (
    <ul role="listbox" aria-label={t("Commands")} className="mb-2 overflow-hidden rounded-md border bg-popover text-sm shadow-sm">
      {matches.map((c) => (
        <li key={c.command} role="option" aria-selected={false}>
          <button
            type="button"
            className="flex w-full flex-wrap items-baseline gap-x-2 px-3 py-1.5 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c.command)}
          >
            <span className="font-mono font-medium">/{c.command}</span>
            {c.usage ? <span className="font-mono text-xs text-muted-foreground">{c.usage}</span> : null}
            <span className="text-xs text-muted-foreground">{c.description}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A command's answer that only the person who ran it sees (not stored). */
export function EphemeralNote({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const t = useT();
  return (
    <div role="status" className="mb-2 flex items-start gap-2 rounded-md border border-dashed bg-muted/50 px-2 py-1.5 text-sm">
      <EyeOffIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-muted-foreground">{t("Only you can see this")}</p>
        <p className="break-words whitespace-pre-wrap">{text}</p>
      </div>
      <button
        type="button"
        aria-label={t("Dismiss")}
        className="rounded p-0.5 text-muted-foreground hover:bg-accent"
        onClick={onDismiss}
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
}
