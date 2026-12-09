"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, ListTodoIcon, Loader2Icon, PenLineIcon, SparklesIcon, TextIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/chat/api-client";
import { useChat } from "@/lib/chat/realtime-provider";
import { typingKey, useComposerFill } from "@/lib/chat/stores";
import { useT } from "@/lib/i18n/client";

type Kind = "summary" | "draft" | "actions";

interface Result {
  kind: Kind;
  text: string | null;
  items: { title: string; owner: string | null; due: string | null }[] | null;
  messages: number;
  unreadOnly: boolean;
}

/** Header button for the optional AI assistant: summarize, draft a reply, list action items. */
export function AssistantButton({
  conversationId,
  canDraft,
  canAddTodos,
}: {
  conversationId: string;
  canDraft: boolean;
  canAddTodos: boolean;
}) {
  const t = useT();
  const { slug, assistant } = useChat();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [instruction, setInstruction] = useState("");
  const [added, setAdded] = useState<Set<number>>(new Set());
  if (!assistant) return null;

  const run = async (kind: Kind) => {
    setBusy(kind);
    setResult(null);
    setAdded(new Set());
    try {
      setResult(
        await api<Result>(`/api/w/${slug}/assistant`, {
          method: "POST",
          body: { conversationId, kind, instruction: kind === "draft" && instruction.trim() ? instruction.trim() : undefined },
        }),
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const addTodo = async (i: number, title: string) => {
    try {
      await api(`/api/w/${slug}/todos`, { method: "POST", body: { conversationId, title: title.slice(0, 200) } });
      setAdded((s) => new Set(s).add(i));
      void qc.invalidateQueries({ queryKey: ["todos"] });
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const spin = (k: Kind) => (busy === k ? <Loader2Icon className="animate-spin" /> : null);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setResult(null);
      }}
    >
      <Button variant="ghost" size="icon-sm" aria-label={t("Assistant")} title={t("Assistant")} onClick={() => setOpen(true)}>
        <SparklesIcon />
      </Button>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Assistant")}</DialogTitle>
          <DialogDescription>
            {t("Reads this chat's recent messages with Claude (an AI). Check what it writes before you rely on it.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void run("summary")}>
              {spin("summary") ?? <TextIcon />} {t("Summarize unread")}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void run("actions")}>
              {spin("actions") ?? <ListTodoIcon />} {t("Action items")}
            </Button>
          </div>
          {canDraft ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run("draft");
              }}
            >
              <Input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                maxLength={500}
                aria-label={t("What should the reply say?")}
                placeholder={t("What should the reply say? (optional)")}
              />
              <Button type="submit" variant="outline" size="sm" disabled={busy !== null}>
                {spin("draft") ?? <PenLineIcon />} {t("Draft a reply")}
              </Button>
            </form>
          ) : null}
          {busy ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Reading the chat…")}
            </p>
          ) : null}
          {result ? (
            <section aria-label={t("Assistant result")} className="grid gap-2 rounded-md border p-3 text-sm">
              <p className="text-xs text-muted-foreground">
                {result.unreadOnly
                  ? t("From {n} unread messages", { n: result.messages })
                  : t("From the latest {n} messages", { n: result.messages })}
              </p>
              {result.kind === "actions" ? (
                result.items?.length ? (
                  <ul className="grid gap-2">
                    {result.items.map((it, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p>{it.title}</p>
                          {it.owner || it.due ? (
                            <p className="text-xs text-muted-foreground">{[it.owner, it.due].filter(Boolean).join(" · ")}</p>
                          ) : null}
                        </div>
                        {!canAddTodos ? null : added.has(i) ? (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <CheckIcon className="size-3" /> {t("Added")}
                          </span>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => void addTodo(i, it.title)}>
                            {t("Add as to-do")}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">{t("No action items found.")}</p>
                )
              ) : (
                <p className="whitespace-pre-wrap">{result.text}</p>
              )}
              {result.kind === "draft" && result.text ? (
                <div>
                  <Button
                    size="sm"
                    onClick={() => {
                      useComposerFill.getState().fill(typingKey(conversationId), result.text ?? "");
                      setOpen(false);
                    }}
                  >
                    {t("Use in message")}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
