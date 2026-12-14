import { csvCell } from "./csv";
import { type Prisma, prisma, type Todo } from "@teamhub/db";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership, stampActivity } from "./conversations";
import { forbidden, invalid, notFound } from "./errors";
import { realtime } from "./events";
import { notifyUser } from "./notifications";
import type { TodoDTO } from "./realtime-types";

export const TODO_STATUSES = ["TODO", "IN_PROGRESS", "DONE"] as const;
export const TODO_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
const MAX_TODOS_LISTED = 1000;

export function toTodoDTO(t: Todo): TodoDTO {
  return {
    id: t.id,
    conversationId: t.conversationId,
    sourceMessageId: t.sourceMessageId,
    title: t.title,
    description: t.description,
    assigneeId: t.assigneeId,
    createdById: t.createdById,
    dueAt: t.dueAt?.toISOString() ?? null,
    priority: t.priority,
    status: t.status,
    position: t.position,
    completedAt: t.completedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

const uuid = z.string().uuid();
const title = z.string().trim().min(1, "Give the to-do a title.").max(200, "Titles can be at most 200 characters.");
const description = z.string().trim().max(4000, "Descriptions can be at most 4000 characters.");
const dueAt = z.string().datetime({ offset: true }).nullable();

export const todoCreateInput = z.object({
  conversationId: uuid.nullish(),
  sourceMessageId: uuid.nullish(),
  title,
  description: description.optional(),
  assigneeId: z.string().min(1).max(64).nullish(),
  dueAt: dueAt.optional(),
  priority: z.enum(TODO_PRIORITIES).optional(),
  status: z.enum(TODO_STATUSES).optional(),
});

export const todoUpdateInput = z
  .object({
    title,
    description,
    assigneeId: z.string().min(1).max(64).nullable(),
    dueAt,
    priority: z.enum(TODO_PRIORITIES),
    status: z.enum(TODO_STATUSES),
    position: z.number().finite(),
  })
  .partial();

/** Assignees must be able to see the to-do: members of its conversation, or active workspace members for personal ones. */
async function assertAssignable(actor: Actor, conversationId: string | null, assigneeId: string) {
  const ok = conversationId
    ? await prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: assigneeId } },
        select: { userId: true },
      })
    : await prisma.workspaceMember.findFirst({
        where: { workspaceId: actor.workspaceId, userId: assigneeId, status: "ACTIVE", user: { isActive: true } },
        select: { userId: true },
      });
  if (!ok) throw invalid(conversationId ? "Assign it to someone in this conversation." : "That person is not an active member.");
}

function publish(t: Todo, extraUserIds: string[] = []) {
  const dto = toTodoDTO(t);
  // Shared to-dos go to the conversation (every member's devices are in its room, which also feeds "My to-dos");
  // personal ones only to their creator and assignee.
  if (t.conversationId) realtime().toConversation(t.conversationId, "todo:changed", { todo: dto });
  else {
    const users = [...new Set([t.createdById, ...(t.assigneeId ? [t.assigneeId] : []), ...extraUserIds])];
    realtime().toUsers(users, "todo:changed", { todo: dto });
  }
  return dto;
}

async function tellAssignee(actor: Actor, t: Todo) {
  if (!t.assigneeId || t.assigneeId === actor.userId) return;
  const who = (await prisma.user.findUnique({ where: { id: actor.userId }, select: { name: true } }))?.name ?? "Someone";
  await notifyUser(t.assigneeId, {
    messageId: null,
    conversationId: t.conversationId,
    threadId: null,
    kind: "todo",
    title: `${who} assigned you a to-do`,
    body: t.title,
    url: `/w/${actor.workspaceSlug}${t.conversationId ? `/c/${t.conversationId}` : ""}?todo=${t.id}`,
  });
}

/** Loads a to-do the actor can see. Shared to-dos need conversation membership; personal ones belong to creator and assignee. */
async function loadTodo(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw notFound("To-do not found.");
  const t = await prisma.todo.findUnique({ where: { id } });
  if (!t || t.workspaceId !== actor.workspaceId) throw notFound("To-do not found.");
  if (t.conversationId) {
    const me = await loadMembership(actor, t.conversationId);
    return { t, convAdmin: me.role === "ADMIN", archived: me.conversation.archivedAt !== null };
  }
  if (t.createdById !== actor.userId && t.assigneeId !== actor.userId) throw notFound("To-do not found.");
  return { t, convAdmin: false, archived: false };
}

export async function createTodo(actor: Actor, input: unknown): Promise<TodoDTO> {
  const parsed = todoCreateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid to-do.");
  const d = parsed.data;
  const conversationId = d.conversationId ?? null;
  if (conversationId) {
    const me = await loadMembership(actor, conversationId);
    if (me.conversation.archivedAt) throw invalid("This channel is archived and read-only.");
  }
  if (d.sourceMessageId) {
    const src = await prisma.message.findUnique({ where: { id: d.sourceMessageId }, select: { conversationId: true } });
    if (!src) throw notFound("Message not found.");
    if (conversationId && src.conversationId !== conversationId) throw invalid("That message is in another conversation.");
    await loadMembership(actor, src.conversationId);
  }
  const assigneeId = d.assigneeId ?? null;
  if (assigneeId) await assertAssignable(actor, conversationId, assigneeId);
  const status = d.status ?? "TODO";
  const t = await prisma.todo.create({
    data: {
      workspaceId: actor.workspaceId,
      conversationId,
      sourceMessageId: d.sourceMessageId ?? null,
      title: d.title,
      description: d.description ?? "",
      assigneeId,
      createdById: actor.userId,
      dueAt: d.dueAt ? new Date(d.dueAt) : null,
      priority: d.priority ?? "MEDIUM",
      status,
      position: Date.now(),
      completedAt: status === "DONE" ? new Date() : null,
    },
  });
  await tellAssignee(actor, t);
  const out = publish(t);
  // Shared to-dos are stamped in their chat; personal ones stay private.
  if (conversationId) {
    await stampActivity(conversationId, actor.userId, (n) => `${n} added a to-do: ${t.title}`, {
      type: "todo_added",
      todoId: t.id,
    });
  }
  return out;
}

export async function updateTodo(actor: Actor, id: string, input: unknown): Promise<TodoDTO> {
  const parsed = todoUpdateInput.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid to-do.");
  const d = parsed.data;
  const { t, archived } = await loadTodo(actor, id);
  if (archived) throw invalid("This channel is archived and read-only.");
  // Personal to-dos: the assignee may only move them along (status and order).
  if (!t.conversationId && t.createdById !== actor.userId) {
    const onlyProgress = Object.keys(d).every((k) => k === "status" || k === "position");
    if (!onlyProgress) throw forbidden("Only the person who created this to-do can edit it.");
  }
  if (d.assigneeId) await assertAssignable(actor, t.conversationId, d.assigneeId);
  const data: Prisma.TodoUpdateInput = {
    ...(d.title !== undefined && { title: d.title }),
    ...(d.description !== undefined && { description: d.description }),
    ...(d.assigneeId !== undefined && { assigneeId: d.assigneeId }),
    ...(d.dueAt !== undefined && { dueAt: d.dueAt ? new Date(d.dueAt) : null }),
    ...(d.priority !== undefined && { priority: d.priority }),
    ...(d.position !== undefined && { position: d.position }),
    ...(d.status !== undefined && {
      status: d.status,
      completedAt: d.status === "DONE" ? (t.completedAt ?? new Date()) : null,
    }),
  };
  const updated = await prisma.todo.update({ where: { id }, data });
  if (d.assigneeId && d.assigneeId !== t.assigneeId) await tellAssignee(actor, updated);
  if (t.conversationId && d.status !== undefined && (d.status === "DONE") !== (t.status === "DONE")) {
    await stampActivity(
      t.conversationId,
      actor.userId,
      (n) => (d.status === "DONE" ? `${n} completed the to-do: ${updated.title}` : `${n} reopened the to-do: ${updated.title}`),
      { type: d.status === "DONE" ? "todo_done" : "todo_reopened", todoId: t.id },
    );
  }
  // The previous assignee of a personal to-do loses it: tell their devices too.
  return publish(updated, t.assigneeId && t.assigneeId !== updated.assigneeId ? [t.assigneeId] : []);
}

export async function deleteTodo(actor: Actor, id: string) {
  const { t, convAdmin, archived } = await loadTodo(actor, id);
  if (archived) throw invalid("This channel is archived and read-only.");
  if (t.createdById !== actor.userId && !convAdmin) throw forbidden("Only the person who created this to-do can delete it.");
  await prisma.todo.delete({ where: { id } });
  const payload = { id: t.id, conversationId: t.conversationId };
  if (t.conversationId) realtime().toConversation(t.conversationId, "todo:deleted", payload);
  else realtime().toUsers([...new Set([t.createdById, ...(t.assigneeId ? [t.assigneeId] : [])])], "todo:deleted", payload);
}

export const todoListInput = z.object({
  /** A conversation's shared list, or "mine": everything assigned to me plus my personal to-dos. */
  scope: z.union([z.literal("mine"), uuid]),
  status: z.enum(TODO_STATUSES).optional(),
  assigneeId: z.string().min(1).max(64).optional(),
});

export async function listTodos(actor: Actor, input: unknown): Promise<TodoDTO[]> {
  const parsed = todoListInput.safeParse(input);
  if (!parsed.success) throw invalid("Invalid filter.");
  const { scope, status, assigneeId } = parsed.data;
  let where: Prisma.TodoWhereInput;
  if (scope === "mine") {
    where = {
      workspaceId: actor.workspaceId,
      AND: [
        {
          OR: [{ assigneeId: actor.userId }, { conversationId: null, createdById: actor.userId }],
        },
        // Never show to-dos from conversations I am no longer in.
        { OR: [{ conversationId: null }, { conversation: { members: { some: { userId: actor.userId } } } }] },
      ],
    };
  } else {
    await loadMembership(actor, scope);
    where = { conversationId: scope };
  }
  const rows = await prisma.todo.findMany({
    where: { ...where, ...(status && { status }), ...(assigneeId && { assigneeId }) },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: MAX_TODOS_LISTED,
  });
  return rows.map(toTodoDTO);
}

/** CSV report of a to-do list, for spreadsheets. */
export async function todoReportCsv(actor: Actor, input: unknown): Promise<string> {
  const todos = await listTodos(actor, input);
  const userIds = [...new Set(todos.flatMap((t) => [t.assigneeId, t.createdById]).filter((x): x is string => !!x))];
  const convIds = [...new Set(todos.map((t) => t.conversationId).filter((x): x is string => !!x))];
  const [users, convs] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    prisma.conversation.findMany({ where: { id: { in: convIds } }, select: { id: true, name: true, kind: true } }),
  ]);
  const name = new Map(users.map((u) => [u.id, u.name]));
  const conv = new Map(convs.map((c) => [c.id, c.kind === "CHANNEL" ? `#${c.name ?? ""}` : "Direct message"]));
  const header = [
    "Title",
    "Status",
    "Priority",
    "Assignee",
    "Due",
    "Conversation",
    "Created by",
    "Created",
    "Completed",
    "Description",
  ];
  const lines = todos.map((t) =>
    [
      t.title,
      t.status,
      t.priority,
      t.assigneeId ? (name.get(t.assigneeId) ?? "") : "",
      t.dueAt ?? "",
      t.conversationId ? (conv.get(t.conversationId) ?? "") : "Personal",
      name.get(t.createdById) ?? "",
      t.createdAt,
      t.completedAt ?? "",
      t.description,
    ]
      .map(csvCell)
      .join(","),
  );
  return `﻿${[header.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`;
}
