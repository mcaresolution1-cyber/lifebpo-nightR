"use client";

import { useChat } from "@/lib/chat/realtime-provider";
import { typingKey, useTyping } from "@/lib/chat/stores";
import { useT } from "@/lib/i18n/client";

/** "Ana is typing…" for a conversation, or for one thread when threadId is given. */
export function TypingIndicator({ conversationId, threadId }: { conversationId: string; threadId?: string }) {
  const t = useT();
  const { names, myId } = useChat();
  const users = useTyping((s) => s.typing[typingKey(conversationId, threadId)]);
  const ids = Object.keys(users ?? {}).filter((id) => id !== myId); // expired entries are pruned by the store
  const name = (id: string | undefined) => (id ? (names[id] ?? t("Someone")) : t("Someone"));
  const label =
    ids.length === 0
      ? ""
      : ids.length === 1
        ? t("{name} is typing…", { name: name(ids[0]) })
        : ids.length === 2
          ? t("{a} and {b} are typing…", { a: name(ids[0]), b: name(ids[1]) })
          : t("Several people are typing…");
  return (
    <p className="h-5 px-4 text-xs text-muted-foreground" aria-live="polite">
      {label}
    </p>
  );
}
