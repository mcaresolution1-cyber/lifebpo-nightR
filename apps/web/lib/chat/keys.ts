import type { MessageDTO, OpsArea } from "@teamhub/core/realtime-types";

export const keys = {
  conversations: (slug: string) => ["conversations", slug] as const,
  conversation: (slug: string, id: string) => ["conversation", slug, id] as const,
  messages: (id: string) => ["messages", id] as const,
  thread: (rootId: string) => ["thread", rootId] as const,
  members: (id: string) => ["members", id] as const,
  pins: (id: string) => ["pins", id] as const,
  joinable: (slug: string) => ["joinable", slug] as const,
  favorites: (slug: string) => ["favorites", slug] as const,
  files: (slug: string, params: Record<string, string>) => ["files", slug, params] as const,
  search: (slug: string, params: Record<string, string>) => ["search", slug, params] as const,
  unreadTotals: () => ["unread-totals"] as const,
  prefs: (slug: string) => ["prefs", slug] as const,
  /** scope: a conversation id, or "mine". */
  todos: (slug: string, scope: string) => ["todos", slug, scope] as const,
  notes: (conversationId: string) => ["notes", conversationId] as const,
  noteVersions: (noteId: string) => ["note-versions", noteId] as const,
  reminders: (slug: string) => ["reminders", slug] as const,
  call: (conversationId: string) => ["call", conversationId] as const,
  /** Operations pages; "ops:changed" invalidates a whole area. */
  ops: (slug: string, area: OpsArea, ...rest: unknown[]) => ["ops", slug, area, ...rest] as const,
  /** Closer CRM; "crm:lead" invalidates every CRM query of the workspace. */
  crm: (slug: string, ...rest: unknown[]) => ["crm", slug, ...rest] as const,
};

/** A contiguous window of the main timeline. `hasNewer` is true after jumping to an older message. */
export interface MessagesCache {
  messages: MessageDTO[];
  hasMore: boolean;
  hasNewer?: boolean;
}

export interface ThreadCache {
  root: MessageDTO;
  replies: MessageDTO[];
}

export interface ConversationMemberDTO {
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: "ADMIN" | "MEMBER";
  lastReadSeq: number;
  lastDeliveredSeq: number;
}

export interface FavoriteDTO {
  favoritedAt: string;
  conversation: { id: string; kind: string; name: string | null };
  message: MessageDTO;
}
