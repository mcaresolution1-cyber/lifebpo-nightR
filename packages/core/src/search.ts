import { prisma } from "@teamhub/db";
import { z } from "zod";
import type { Actor } from "./context";
import { loadMembership } from "./conversations";
import { messageInclude, toMessageDTO } from "./message-dto";
import type { MessageDTO } from "./realtime-types";

export interface MessageSearchQuery {
  /** Free text. Every word must match (prefix match on the last characters typed). */
  text: string;
  conversationId?: string;
  senderId?: string;
  /** ISO dates, inclusive. */
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface MessageSearchHit {
  message: MessageDTO;
  /** Matching excerpt. Matched words are wrapped in \u0002 … \u0003 so clients can highlight them safely. */
  snippet: string;
  conversation: { id: string; kind: string; name: string | null };
}

/**
 * Search backend. The PostgreSQL one ships by default; a Meilisearch one can replace it later.
 * Implementations must only return messages from conversations the user belongs to.
 */
export interface SearchProvider {
  messages(
    userId: string,
    workspaceId: string,
    q: MessageSearchQuery,
  ): Promise<{ hits: { id: string; snippet: string }[]; hasMore: boolean }>;
}

export const HL_START = "\u0002";
export const HL_END = "\u0003";

/** Turns user input into a safe to_tsquery string: letters and digits only, every term AND-ed, prefix matching. */
export function toPrefixQuery(text: string): string | null {
  const terms = (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).slice(0, 8);
  if (terms.length === 0) return null;
  return terms.map((t) => `'${t.slice(0, 64)}':*`).join(" & ");
}

export class PostgresSearchProvider implements SearchProvider {
  async messages(userId: string, workspaceId: string, q: MessageSearchQuery) {
    const query = toPrefixQuery(q.text);
    if (!query) return { hits: [], hasMore: false };
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50);
    const offset = Math.min(Math.max(q.offset ?? 0, 0), 1000);
    const rows = await prisma.$queryRaw<{ id: string; snippet: string }[]>`
      SELECT m."id"::text AS id,
        ts_headline('simple', m."body", to_tsquery('simple', ${query}),
          'StartSel=' || chr(2) || ', StopSel=' || chr(3) || ', MaxWords=30, MinWords=12, MaxFragments=1') AS snippet
      FROM "messages" m
      JOIN "conversations" c ON c."id" = m."conversationId"
      JOIN "conversation_members" cm ON cm."conversationId" = m."conversationId" AND cm."userId" = ${userId}
      WHERE c."workspaceId" = ${workspaceId}::uuid
        AND m."deletedAt" IS NULL AND m."kind" IN ('TEXT', 'POLL', 'LEAD')
        AND m."searchVector" @@ to_tsquery('simple', ${query})
        AND (${q.conversationId ?? null}::uuid IS NULL OR m."conversationId" = ${q.conversationId ?? null}::uuid)
        AND (${q.senderId ?? null}::text IS NULL OR m."senderId" = ${q.senderId ?? null})
        AND (${q.from ?? null}::timestamptz IS NULL OR m."createdAt" >= ${q.from ?? null}::timestamptz)
        AND (${q.to ?? null}::timestamptz IS NULL OR m."createdAt" < ${q.to ?? null}::timestamptz + interval '1 day')
      ORDER BY ts_rank(m."searchVector", to_tsquery('simple', ${query})) DESC, m."createdAt" DESC
      LIMIT ${limit + 1} OFFSET ${offset}`;
    return { hits: rows.slice(0, limit), hasMore: rows.length > limit };
  }
}

const holder = globalThis as unknown as { __teamhubSearch?: SearchProvider };
export function setSearchProvider(p: SearchProvider) {
  holder.__teamhubSearch = p;
}
export function searchProvider(): SearchProvider {
  return (holder.__teamhubSearch ??= new PostgresSearchProvider());
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Message search for the search panel. Filters are validated; results never leave the user's conversations. */
export async function searchMessages(
  actor: Actor,
  q: MessageSearchQuery,
): Promise<{ hits: MessageSearchHit[]; hasMore: boolean }> {
  const text = String(q.text ?? "").slice(0, 200);
  const conversationId = q.conversationId && z.string().uuid().safeParse(q.conversationId).success ? q.conversationId : undefined;
  if (conversationId) await loadMembership(actor, conversationId);
  const result = await searchProvider().messages(actor.userId, actor.workspaceId, {
    text,
    conversationId,
    senderId: q.senderId && /^[A-Za-z0-9_-]{1,64}$/.test(q.senderId) ? q.senderId : undefined,
    from: q.from && isoDate.safeParse(q.from).success ? q.from : undefined,
    to: q.to && isoDate.safeParse(q.to).success ? q.to : undefined,
    limit: q.limit,
    offset: q.offset,
  });
  if (result.hits.length === 0) return { hits: [], hasMore: false };
  const rows = await prisma.message.findMany({
    // Re-check membership here too, so a third-party provider can never leak messages.
    where: { id: { in: result.hits.map((h) => h.id) }, conversation: { members: { some: { userId: actor.userId } } } },
    include: { ...messageInclude, conversation: { select: { id: true, kind: true, name: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    hits: result.hits.flatMap((h) => {
      const r = byId.get(h.id);
      return r ? [{ message: toMessageDTO(r), snippet: h.snippet, conversation: r.conversation }] : [];
    }),
    hasMore: result.hasMore,
  };
}

/** People in this workspace by name or email. */
export async function searchPeople(actor: Actor, text: string, limit = 10) {
  const q = text.trim().slice(0, 100);
  if (!q) return [];
  const rows = await prisma.workspaceMember.findMany({
    where: {
      workspaceId: actor.workspaceId,
      status: "ACTIVE",
      user: {
        isActive: true,
        OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }],
      },
    },
    include: { user: { select: { id: true, name: true, email: true, image: true } } },
    take: Math.min(limit, 50),
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((r) => ({ ...r.user, role: r.role, jobTags: r.jobTags }));
}

/** Channels I belong to plus public channels I could join, by name or purpose. */
export async function searchChannels(actor: Actor, text: string, limit = 10) {
  const q = text.trim().slice(0, 100);
  if (!q) return [];
  const rows = await prisma.conversation.findMany({
    where: {
      workspaceId: actor.workspaceId,
      kind: "CHANNEL",
      OR: [{ name: { contains: q, mode: "insensitive" } }, { purpose: { contains: q, mode: "insensitive" } }],
      AND: [{ OR: [{ members: { some: { userId: actor.userId } } }, { visibility: "PUBLIC", archivedAt: null }] }],
    },
    include: { members: { where: { userId: actor.userId }, select: { userId: true } }, _count: { select: { members: true } } },
    take: Math.min(limit, 50),
    orderBy: { name: "asc" },
  });
  return rows.map((c) => ({
    id: c.id,
    name: c.name ?? "",
    purpose: c.purpose,
    visibility: c.visibility,
    isAnnouncement: c.isAnnouncement,
    archived: c.archivedAt !== null,
    memberCount: c._count.members,
    joined: c.members.length > 0,
  }));
}
