"use client";

import { MAX_MESSAGE_LENGTH } from "@teamhub/core/realtime-types";
import { SendHorizontalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useSendMessage } from "@/lib/chat/hooks";
import { useChat } from "@/lib/chat/realtime-provider";

const TYPING_REFRESH_MS = 3_000;
const TYPING_IDLE_MS = 4_000;

export function Composer({
  conversationId,
  placeholder,
  disabledReason,
}: {
  conversationId: string;
  placeholder: string;
  disabledReason?: string;
}) {
  const { socket } = useChat();
  const send = useSendMessage(conversationId);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingSent = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const stopTyping = () => {
    clearTimeout(idleTimer.current);
    if (lastTypingSent.current) socket?.emit("typing:set", { conversationId, typing: false });
    lastTypingSent.current = 0;
  };

  useEffect(() => {
    ref.current?.focus();
    return () => {
      clearTimeout(idleTimer.current);
    };
  }, [conversationId]);

  // Grow with content up to ~8 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  if (disabledReason) {
    return <div className="border-t px-4 py-3 text-center text-sm text-muted-foreground">{disabledReason}</div>;
  }

  const submit = () => {
    if (!text.trim() || text.length > MAX_MESSAGE_LENGTH) return;
    send(text);
    setText("");
    stopTyping();
  };

  return (
    <form
      className="border-t p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex items-end gap-2 rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/40">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          aria-label={placeholder}
          placeholder={placeholder}
          maxLength={MAX_MESSAGE_LENGTH}
          className="max-h-[200px] min-h-6 flex-1 resize-none bg-transparent px-1 text-sm outline-none"
          onChange={(e) => {
            setText(e.target.value);
            const now = Date.now();
            if (e.target.value && now - lastTypingSent.current > TYPING_REFRESH_MS) {
              socket?.emit("typing:set", { conversationId, typing: true });
              lastTypingSent.current = now;
            }
            clearTimeout(idleTimer.current);
            idleTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onBlur={stopTyping}
        />
        <Button type="submit" size="icon-sm" aria-label="Send" disabled={!text.trim()}>
          <SendHorizontalIcon />
        </Button>
      </div>
      <p className="mt-1 hidden text-[11px] text-muted-foreground sm:block">Enter to send · Shift+Enter for a new line</p>
    </form>
  );
}
