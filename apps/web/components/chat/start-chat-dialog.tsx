"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { useQueryClient } from "@tanstack/react-query";
import { HashIcon, LockIcon, MessageSquarePlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ShellMember } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormMessage } from "@/components/ui/form-message";
import { api } from "@/lib/chat/api-client";
import { useConversations } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { PeoplePicker } from "./people-picker";

/** Opens with the "Start a chat" button or Ctrl/Cmd+K. Pick one person for a DM, several for a group, or jump to a channel. */
export function StartChatDialog({
  members,
  canStartGroup,
  open,
  onOpenChange,
}: {
  members: ShellMember[];
  canStartGroup: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { slug, myId } = useChat();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: conversations = [] } = useConversations();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const change = (o: boolean) => {
    if (!o) {
      setSelected([]);
      setError(undefined);
    }
    onOpenChange(o);
  };

  const channels = useMemo(() => conversations.filter((c) => c.kind === "CHANNEL" && !c.archived).slice(0, 8), [conversations]);

  async function start(userIds: string[]) {
    setPending(true);
    setError(undefined);
    try {
      const conv = await api<ConversationSummaryDTO>(`/api/w/${slug}/conversations`, {
        method: "POST",
        body: { type: "direct", userIds },
      });
      await qc.invalidateQueries({ queryKey: keys.conversations(slug) });
      change(false);
      router.push(`/w/${slug}/c/${conv.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the chat.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Start a chat</DialogTitle>
          <DialogDescription>
            {canStartGroup
              ? "Choose one person for a direct message, or several for a group chat."
              : "Choose a person to message. Group chats are started by managers and admins."}
          </DialogDescription>
        </DialogHeader>
        <PeoplePicker
          members={members}
          selected={selected}
          // Without the right to start groups, picking someone replaces the earlier choice.
          onChange={(ids) => setSelected(canStartGroup ? ids : ids.slice(-1))}
          exclude={[myId]}
          autoFocus
        />
        {channels.length ? (
          <div className="grid gap-1">
            <p className="text-xs font-medium text-muted-foreground">Your channels</p>
            <div className="flex flex-wrap gap-1">
              {channels.map((c) => (
                <Button
                  key={c.id}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    change(false);
                    router.push(`/w/${slug}/c/${c.id}`);
                  }}
                >
                  {c.visibility === "PRIVATE" ? <LockIcon /> : <HashIcon />} {c.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        <FormMessage message={error} />
        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => start([])} disabled={pending}>
            Message myself
          </Button>
          <Button onClick={() => start(selected)} disabled={pending || selected.length === 0}>
            <MessageSquarePlusIcon /> {selected.length > 1 ? `Start group chat (${selected.length + 1})` : "Open chat"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
