"use client";

import { PinIcon } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePins } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";
import { useJump } from "@/lib/chat/stores";
import { shortTime } from "./format";

/** Header button listing the conversation's pinned messages; choosing one scrolls to it. */
export function PinsButton({ conversationId }: { conversationId: string }) {
  const { names } = useChat();
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError } = usePins(conversationId, open);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Pinned messages"
        title="Pinned messages"
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <PinIcon className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <h3 className="border-b px-3 py-2 text-sm font-semibold">Pinned messages</h3>
        <div className="max-h-96 overflow-y-auto p-1">
          {isLoading ? (
            <p className="p-2 text-sm text-muted-foreground">Loading…</p>
          ) : isError ? (
            <p className="p-2 text-sm text-destructive">Could not load pinned messages.</p>
          ) : !data?.length ? (
            <p className="p-3 text-sm text-muted-foreground">Nothing is pinned yet. Pin important messages from their menu.</p>
          ) : (
            <ul>
              {data.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className="block w-full rounded p-2 text-start hover:bg-accent"
                    onClick={() => {
                      useJump.getState().jump(conversationId, m.id);
                      setOpen(false);
                    }}
                  >
                    <span className="flex items-baseline gap-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {m.senderId ? (names[m.senderId] ?? "Former member") : "TeamHub"}
                      </span>
                      <span className="ms-auto">{shortTime(m.createdAt)}</span>
                    </span>
                    <span className="line-clamp-3 text-sm">
                      {m.body || (m.attachments[0] ? `📎 ${m.attachments[0].name}` : "")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
