"use client";

import type { ConversationSummaryDTO, NotifyLevelDTO } from "@teamhub/core/realtime-types";
import { useQueryClient } from "@tanstack/react-query";
import { BellIcon, BellOffIcon, BellRingIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";

/** Muting "until I unmute" stores a far-future time, so every mute is a timestamp. */
const FOREVER = "2100-01-01T00:00:00.000Z";

export function isMuted(c: Pick<ConversationSummaryDTO, "mutedUntil">, now = Date.now()): boolean {
  return !!c.mutedUntil && new Date(c.mutedUntil).getTime() > now;
}

export function NotifyIcon({ c, className }: { c: ConversationSummaryDTO; className?: string }): ReactNode {
  if (isMuted(c) || c.notifyLevel === "NONE") return <BellOffIcon className={className} aria-hidden />;
  if (c.notifyLevel === "ALL") return <BellRingIcon className={className} aria-hidden />;
  return <BellIcon className={className} aria-hidden />;
}

function useUpdate(c: ConversationSummaryDTO) {
  const { slug } = useChat();
  const qc = useQueryClient();
  const t = useT();
  return async (body: { level?: NotifyLevelDTO; mutedUntil?: string | null }, done?: string) => {
    try {
      const res = await api<{ notifyLevel: NotifyLevelDTO; mutedUntil: string | null }>(
        `/api/w/${slug}/conversations/${c.id}/notify`,
        { method: "PATCH", body },
      );
      const patch = (x: ConversationSummaryDTO) => (x.id === c.id ? { ...x, ...res } : x);
      qc.setQueryData<ConversationSummaryDTO[]>(keys.conversations(slug), (list) => list?.map(patch));
      qc.setQueryData<ConversationSummaryDTO>(keys.conversation(slug, c.id), (x) => (x ? patch(x) : x));
      void qc.invalidateQueries({ queryKey: keys.unreadTotals() });
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not update."));
    }
  };
}

/** Menu items for a chat's notification level and mute; placed inside a DropdownMenuContent. */
export function NotifyMenuItems({ c }: { c: ConversationSummaryDTO }) {
  const t = useT();
  const update = useUpdate(c);
  const muted = isMuted(c);
  const defaultLabel = c.kind === "CHANNEL" ? t("Default (mentions only)") : t("Default (all messages)");
  const muteFor = (hours: number | null, label: string) => (
    <DropdownMenuItem
      onSelect={() =>
        void update(
          { mutedUntil: hours === null ? FOREVER : new Date(Date.now() + hours * 3_600_000).toISOString() },
          t("Muted {duration}", { duration: label }),
        )
      }
    >
      <BellOffIcon /> {t("Mute {duration}", { duration: label })}
    </DropdownMenuItem>
  );
  return (
    <>
      <DropdownMenuLabel>{t("Notify me about")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={c.notifyLevel} onValueChange={(v) => void update({ level: v as NotifyLevelDTO })}>
        <DropdownMenuRadioItem value="DEFAULT">{defaultLabel}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="ALL">{t("All new messages")}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="MENTIONS">{t("Mentions only")}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="NONE">{t("Nothing")}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      {muted ? (
        <>
          <DropdownMenuLabel className="font-normal text-muted-foreground">
            {c.mutedUntil === FOREVER
              ? t("Muted until you unmute")
              : t("Muted until {time}", {
                  time: new Date(c.mutedUntil!).toLocaleString(undefined, {
                    weekday: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  }),
                })}
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => void update({ mutedUntil: null }, t("Unmuted"))}>
            <BellIcon /> {t("Unmute")}
          </DropdownMenuItem>
        </>
      ) : (
        <>
          {muteFor(1, t("for 1 hour"))}
          {muteFor(8, t("for 8 hours"))}
          {muteFor(24, t("for 24 hours"))}
          {muteFor(null, t("until I unmute"))}
        </>
      )}
    </>
  );
}
