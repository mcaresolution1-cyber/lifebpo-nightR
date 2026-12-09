"use client";

import type { TodoDTO, TodoPriorityDTO, TodoStatusDTO } from "@teamhub/core/realtime-types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  CircleIcon,
  DownloadIcon,
  KanbanSquareIcon,
  ListIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { useConversations, useMembers } from "@/lib/chat/hooks";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { cn } from "@/lib/utils";
import { PanelFrame } from "./side-panels";

export const STATUS_LABEL: Record<TodoStatusDTO, string> = {
  TODO: msg("To do"),
  IN_PROGRESS: msg("In progress"),
  DONE: msg("Done"),
};
export const PRIORITY_LABEL: Record<TodoPriorityDTO, string> = {
  LOW: msg("Low"),
  MEDIUM: msg("Medium"),
  HIGH: msg("High"),
  URGENT: msg("Urgent"),
};
const PRIORITY_CLASS: Record<TodoPriorityDTO, string> = {
  LOW: "text-muted-foreground",
  MEDIUM: "text-sky-700 dark:text-sky-400",
  HIGH: "text-amber-700 dark:text-amber-400",
  URGENT: "text-red-700 dark:text-red-400",
};
const STATUSES: TodoStatusDTO[] = ["TODO", "IN_PROGRESS", "DONE"];
const STATUS_ICON = { TODO: CircleIcon, IN_PROGRESS: CircleDashedIcon, DONE: CheckCircle2Icon } as const;

const dateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
/** Due dates are whole days: stored as the end of that day in the browser's time zone. */
const fromDateInput = (v: string) => (v ? new Date(`${v}T23:59:00`).toISOString() : null);

function useTodoMutations() {
  const { slug } = useChat();
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: ["todos", slug] });
  const onError = (e: Error) => toast.error(e.message);
  return {
    create: useMutation({
      mutationFn: (body: Record<string, unknown>) => api<TodoDTO>(`/api/w/${slug}/todos`, { method: "POST", body }),
      onSuccess: refresh,
      onError,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
        api<TodoDTO>(`/api/w/${slug}/todos/${id}`, { method: "PATCH", body }),
      onMutate: async ({ id, ...body }) => {
        // Optimistic: move the card at once (Kanban drag and status changes).
        await qc.cancelQueries({ queryKey: ["todos", slug] });
        qc.setQueriesData<TodoDTO[]>({ queryKey: ["todos", slug] }, (prev) =>
          prev?.map((t) => (t.id === id ? ({ ...t, ...body } as TodoDTO) : t)),
        );
      },
      onSettled: refresh,
      onError,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/api/w/${slug}/todos/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
      onError,
    }),
  };
}

/** People a to-do can be assigned to: the conversation's members, or everyone for a personal to-do. */
function useAssignees(conversationId: string | null) {
  const { names } = useChat();
  const { data: members } = useMembers(conversationId ?? "", !!conversationId);
  if (conversationId) return (members ?? []).map((m) => ({ id: m.userId, name: m.name }));
  return Object.entries(names)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function TodoDialog({
  open,
  onOpenChange,
  conversationId,
  todo,
  source,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  conversationId: string | null;
  /** Editing an existing to-do. */
  todo?: TodoDTO;
  /** Creating from a message. */
  source?: { messageId: string; text: string };
}) {
  const t = useT();
  const { myId } = useChat();
  const { create, update } = useTodoMutations();
  const [shared, setShared] = useState(todo ? todo.conversationId !== null : conversationId !== null);
  const target = todo ? todo.conversationId : shared ? conversationId : null;
  const assignees = useAssignees(target);
  const [title, setTitle] = useState(todo?.title ?? source?.text.replace(/\s+/g, " ").slice(0, 200) ?? "");
  const [description, setDescription] = useState(todo?.description ?? "");
  const [assigneeId, setAssigneeId] = useState(todo?.assigneeId ?? (conversationId ? "" : myId));
  const [due, setDue] = useState(dateInput(todo?.dueAt ?? null));
  const [priority, setPriority] = useState<TodoPriorityDTO>(todo?.priority ?? "MEDIUM");

  async function save() {
    const body = {
      title,
      description,
      assigneeId: assigneeId || null,
      dueAt: fromDateInput(due),
      priority,
    };
    if (todo) await update.mutateAsync({ id: todo.id, ...body });
    else
      await create.mutateAsync({
        ...body,
        conversationId: target,
        ...(source ? { sourceMessageId: source.messageId } : {}),
      });
    toast.success(todo ? t("To-do updated") : t("To-do added"));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{todo ? t("Edit to-do") : t("New to-do")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save().catch(() => {});
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="todo-title">{t("Title")}</Label>
            <Input id="todo-title" value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="todo-desc">{t("Details")}</Label>
            <textarea
              id="todo-desc"
              value={description}
              maxLength={4000}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-ring"
            />
          </div>
          {!todo && conversationId ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => {
                  setShared(e.target.checked);
                  setAssigneeId(e.target.checked ? "" : myId);
                }}
              />
              {t("Share with this conversation")}
            </label>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="todo-assignee">{t("Assignee")}</Label>
              <NativeSelect id="todo-assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">{t("Nobody")}</option>
                {assignees.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id === myId ? t("Me") : a.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="todo-priority">{t("Priority")}</Label>
              <NativeSelect id="todo-priority" value={priority} onChange={(e) => setPriority(e.target.value as TodoPriorityDTO)}>
                {(Object.keys(PRIORITY_LABEL) as TodoPriorityDTO[]).map((p) => (
                  <option key={p} value={p}>
                    {t(PRIORITY_LABEL[p])}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="todo-due">{t("Due date")}</Label>
              <Input id="todo-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={!title.trim() || create.isPending || update.isPending}>
              {todo ? t("Save") : t("Add to-do")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function dueLabel(t: ReturnType<typeof useT>, iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const days = Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 0) return t("Today");
  if (days === 1) return t("Tomorrow");
  if (days === -1) return t("Yesterday");
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function TodoCard({
  todo,
  showConversation,
  onEdit,
  draggable,
}: {
  todo: TodoDTO;
  showConversation: boolean;
  onEdit: () => void;
  draggable?: boolean;
}) {
  const t = useT();
  const { names, myId, slug } = useChat();
  const { data: conversations = [] } = useConversations();
  const { update, remove } = useTodoMutations();
  const conv = todo.conversationId ? conversations.find((c) => c.id === todo.conversationId) : null;
  const overdue = todo.dueAt && todo.status !== "DONE" && new Date(todo.dueAt) < new Date();
  const Icon = STATUS_ICON[todo.status];
  const next: TodoStatusDTO = todo.status === "DONE" ? "TODO" : "DONE";
  const canDelete = todo.createdById === myId || conv?.myRole === "ADMIN";
  const canEdit = todo.conversationId !== null || todo.createdById === myId;
  return (
    <li
      className="group rounded-md border bg-card p-2 text-sm"
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData("text/todo-id", todo.id)}
      data-todo-id={todo.id}
      data-testid="todo"
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-label={todo.status === "DONE" ? t("Mark as not done") : t("Mark as done")}
          className={cn("mt-0.5 shrink-0", todo.status === "DONE" ? "text-emerald-600" : "text-muted-foreground")}
          onClick={() => update.mutate({ id: todo.id, status: next })}
        >
          <Icon className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <p className={cn("break-words", todo.status === "DONE" && "text-muted-foreground line-through")}>{todo.title}</p>
          {todo.description ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{todo.description}</p> : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span className={PRIORITY_CLASS[todo.priority]}>{t(PRIORITY_LABEL[todo.priority])}</span>
            {todo.dueAt ? (
              <span className={cn("inline-flex items-center gap-1", overdue && "font-medium text-destructive")}>
                <CalendarIcon className="size-3" aria-hidden />
                {dueLabel(t, todo.dueAt)}
              </span>
            ) : null}
            {todo.assigneeId ? (
              <span className="inline-flex items-center gap-1">
                <UserAvatar name={names[todo.assigneeId] ?? "?"} className="size-4 text-[8px]" />
                {todo.assigneeId === myId ? t("Me") : (names[todo.assigneeId] ?? t("Former member"))}
              </span>
            ) : null}
            {showConversation ? (
              <span>{conv ? (conv.kind === "CHANNEL" ? `#${conv.name}` : conv.name) : t("Personal")}</span>
            ) : null}
            {todo.sourceMessageId && todo.conversationId ? (
              <Link
                href={`/w/${slug}/c/${todo.conversationId}?msg=${todo.sourceMessageId}`}
                className="inline-flex items-center gap-1 underline"
              >
                <MessageSquareIcon className="size-3" aria-hidden /> {t("Message")}
              </Link>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          {canEdit ? (
            <Button variant="ghost" size="icon-sm" aria-label={t("Edit to-do")} onClick={onEdit}>
              <PencilIcon />
            </Button>
          ) : null}
          {canDelete ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("Delete to-do")}
              onClick={() => {
                if (window.confirm(t("Delete this to-do?"))) remove.mutate(todo.id);
              }}
            >
              <Trash2Icon />
            </Button>
          ) : null}
        </div>
      </div>
      {/* Keyboard and screen-reader alternative to dragging between columns. */}
      <label className="sr-only" htmlFor={`status-${todo.id}`}>
        {t("Status")}
      </label>
      <NativeSelect
        id={`status-${todo.id}`}
        value={todo.status}
        className="mt-1.5 h-7 text-xs"
        onChange={(e) => update.mutate({ id: todo.id, status: e.target.value })}
      >
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(STATUS_LABEL[s])}
          </option>
        ))}
      </NativeSelect>
    </li>
  );
}

export function TodosPanel({
  currentConversationId,
  onClose,
  initialScope,
}: {
  currentConversationId: string | null;
  onClose: () => void;
  initialScope?: "mine" | "conversation";
}) {
  const t = useT();
  const { slug, myId } = useChat();
  const { update } = useTodoMutations();
  const [scopeKind, setScopeKind] = useState<"mine" | "conversation">(
    initialScope ?? (currentConversationId ? "conversation" : "mine"),
  );
  const scope = scopeKind === "conversation" && currentConversationId ? currentConversationId : "mine";
  const [view, setView] = useState<"list" | "board">("list");
  const [status, setStatus] = useState<"" | TodoStatusDTO>("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [editing, setEditing] = useState<TodoDTO | "new" | null>(null);

  const { data: todos = [], isLoading } = useQuery({
    queryKey: keys.todos(slug, scope),
    queryFn: () => api<TodoDTO[]>(`/api/w/${slug}/todos?scope=${scope}`),
  });
  const shown = useMemo(
    () => todos.filter((x) => (!status || view === "board" || x.status === status) && (!onlyMine || x.assigneeId === myId)),
    [todos, status, onlyMine, myId, view],
  );

  function dropInto(column: TodoStatusDTO, todoId: string, beforeId: string | null) {
    const col = shown.filter((x) => x.status === column && x.id !== todoId);
    const idx = beforeId ? col.findIndex((x) => x.id === beforeId) : col.length;
    const prev = col[idx - 1]?.position;
    const next = col[idx]?.position;
    const position =
      prev === undefined && next === undefined
        ? 0
        : prev === undefined
          ? next! - 1
          : next === undefined
            ? prev + 1
            : (prev + next) / 2;
    update.mutate({ id: todoId, status: column, position });
  }

  const reportUrl = `/api/w/${slug}/todos/report?scope=${scope}${status && view === "list" ? `&status=${status}` : ""}`;

  return (
    <PanelFrame title={t("To-dos")} onClose={onClose} wide={view === "board"} testId="todos">
      <div role="tablist" className="flex gap-1 rounded-md bg-muted p-0.5">
        {(currentConversationId ? (["conversation", "mine"] as const) : (["mine"] as const)).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={scopeKind === k}
            onClick={() => setScopeKind(k)}
            className={cn(
              "flex-1 rounded px-2 py-1 text-xs font-medium text-muted-foreground",
              scopeKind === k && "bg-background text-foreground shadow-xs",
            )}
          >
            {k === "mine" ? t("My to-dos") : t("This conversation")}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" onClick={() => setEditing("new")}>
          <PlusIcon /> {t("New to-do")}
        </Button>
        <div className="ms-auto flex items-center gap-0.5">
          <Button
            variant={view === "list" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={t("List view")}
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <ListIcon />
          </Button>
          <Button
            variant={view === "board" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={t("Board view")}
            aria-pressed={view === "board"}
            onClick={() => setView("board")}
          >
            <KanbanSquareIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" asChild>
            <a href={reportUrl} download aria-label={t("Download report (CSV)")} title={t("Download report (CSV)")}>
              <DownloadIcon />
            </a>
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {view === "list" ? (
          <NativeSelect
            aria-label={t("Status")}
            value={status}
            className="h-8 w-auto text-xs"
            onChange={(e) => setStatus(e.target.value as "" | TodoStatusDTO)}
          >
            <option value="">{t("All statuses")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(STATUS_LABEL[s])}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {scope !== "mine" ? (
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
            {t("Assigned to me")}
          </label>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : view === "list" ? (
          shown.length ? (
            <ul className="flex flex-col gap-1.5">
              {[...shown]
                .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || a.position - b.position)
                .map((x) => (
                  <TodoCard key={x.id} todo={x} showConversation={scope === "mine"} onEdit={() => setEditing(x)} />
                ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("Nothing to do here.")}</p>
          )
        ) : (
          <div className="grid h-full min-h-64 grid-cols-3 gap-2">
            {STATUSES.map((col) => (
              <section
                key={col}
                aria-label={t(STATUS_LABEL[col])}
                className="flex min-h-0 flex-col rounded-md bg-muted/60 p-1.5"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData("text/todo-id");
                  const before = (e.target as HTMLElement).closest("[data-todo-id]")?.getAttribute("data-todo-id") ?? null;
                  if (id) dropInto(col, id, before === id ? null : before);
                }}
                data-testid={`column-${col}`}
              >
                <h3 className="mb-1.5 px-1 text-xs font-semibold text-muted-foreground">
                  {t(STATUS_LABEL[col])} · {shown.filter((x) => x.status === col).length}
                </h3>
                <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
                  {shown
                    .filter((x) => x.status === col)
                    .sort((a, b) => a.position - b.position)
                    .map((x) => (
                      <TodoCard key={x.id} todo={x} showConversation={scope === "mine"} onEdit={() => setEditing(x)} draggable />
                    ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>
      {editing ? (
        <TodoDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          conversationId={scope === "mine" ? null : scope}
          todo={editing === "new" ? undefined : editing}
        />
      ) : null}
    </PanelFrame>
  );
}
