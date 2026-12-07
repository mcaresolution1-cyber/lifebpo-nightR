"use client";

import { useChat } from "@/lib/chat/realtime-provider";
import { typingKey, useTyping } from "@/lib/chat/stores";

/** "Ana is typing…" for a conversation, or for one thread when threadId is given. */
export function TypingIndicator({ conversationId, threadId }: { conversationId: string; threadId?: string }) {
  const { names, myId } = useChat();
  const users = useTyping((s) => s.typing[typingKey(conversationId, threadId)]);
  const ids = Object.keys(users ?? {}).filter((id) => id !== myId); // expired entries are pruned by the store
  const name = (id: string | undefined) => (id ? (names[id] ?? "Someone") : "Someone");
  const label =
    ids.length === 0
      ? ""
      : ids.length === 1
        ? `${name(ids[0])} is typing…`
        : ids.length === 2
          ? `${name(ids[0])} and ${name(ids[1])} are typing…`
          : "Several people are typing…";
  return (
    <p className="h-5 px-4 text-xs text-muted-foreground" aria-live="polite">
      {label}
    </p>
  );
}
