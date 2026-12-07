"use client";

import { useTyping } from "@/lib/chat/stores";
import { useChat } from "@/lib/chat/realtime-provider";

export function TypingIndicator({ conversationId }: { conversationId: string }) {
  const { names, myId } = useChat();
  const users = useTyping((s) => s.typing[conversationId]);
  const ids = Object.entries(users ?? {})
    // Expired entries are pruned by the store every couple of seconds.
    .filter(([id]) => id !== myId)
    .map(([id]) => id);
  const label =
    ids.length === 0
      ? ""
      : ids.length === 1
        ? `${names[ids[0]!] ?? "Someone"} is typing…`
        : ids.length === 2
          ? `${names[ids[0]!] ?? "Someone"} and ${names[ids[1]!] ?? "someone"} are typing…`
          : "Several people are typing…";
  return (
    <p className="h-5 px-4 text-xs text-muted-foreground" aria-live="polite">
      {label}
    </p>
  );
}
