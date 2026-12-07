export const keys = {
  conversations: (slug: string) => ["conversations", slug] as const,
  conversation: (slug: string, id: string) => ["conversation", slug, id] as const,
  messages: (id: string) => ["messages", id] as const,
  members: (id: string) => ["members", id] as const,
  joinable: (slug: string) => ["joinable", slug] as const,
  unreadTotals: () => ["unread-totals"] as const,
};

export interface MessagesCache {
  messages: import("@teamhub/core/realtime-types").MessageDTO[];
  hasMore: boolean;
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
