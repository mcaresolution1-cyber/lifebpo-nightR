"use client";

import { HashIcon, LockIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useConversations, useMessageActions } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { ConversationAvatar } from "./conversation-avatar";

const MAX_TARGETS = 10;

export function ForwardDialog({
  messageId,
  preview,
  open,
  onOpenChange,
}: {
  messageId: string;
  preview: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { names, myId } = useChat();
  const { data: conversations = [] } = useConversations();
  const { forward } = useMessageActions();
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return conversations.filter((c) => !c.archived && (!term || c.name.toLowerCase().includes(term))).slice(0, 50);
  }, [conversations, q]);

  const change = (o: boolean) => {
    if (!o) {
      setQ("");
      setSelected([]);
    }
    onOpenChange(o);
  };

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_TARGETS ? s : [...s, id]));

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription className="line-clamp-2">{preview || "Attachment"}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          placeholder="Search conversations"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search conversations"
        />
        <ul className="max-h-72 overflow-y-auto rounded-md border" aria-label="Conversations">
          {list.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent">
                <input
                  type="checkbox"
                  checked={selected.includes(c.id)}
                  onChange={() => toggle(c.id)}
                  disabled={!selected.includes(c.id) && selected.length >= MAX_TARGETS}
                />
                {c.kind === "CHANNEL" ? (
                  c.visibility === "PRIVATE" ? (
                    <LockIcon className="size-4 text-muted-foreground" aria-hidden />
                  ) : (
                    <HashIcon className="size-4 text-muted-foreground" aria-hidden />
                  )
                ) : (
                  <ConversationAvatar c={c} myName={names[myId] ?? ""} />
                )}
                <span className="truncate text-sm">{c.name}</span>
              </label>
            </li>
          ))}
          {list.length === 0 ? (
            <li className="px-3 py-4 text-center text-sm text-muted-foreground">No conversations found.</li>
          ) : null}
        </ul>
        <DialogFooter>
          <span className="me-auto self-center text-xs text-muted-foreground">
            {selected.length}/{MAX_TARGETS} selected
          </span>
          <Button variant="ghost" onClick={() => change(false)}>
            Cancel
          </Button>
          <Button
            disabled={!selected.length || forward.isPending}
            onClick={() =>
              forward.mutate(
                { id: messageId, conversationIds: selected },
                {
                  onSuccess: () => {
                    toast.success(selected.length === 1 ? "Forwarded" : `Forwarded to ${selected.length} conversations`);
                    change(false);
                  },
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          >
            Forward
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
