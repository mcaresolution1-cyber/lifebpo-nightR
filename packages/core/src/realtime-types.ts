/**
 * Client-safe types shared by the web client, the realtime service and core.
 * Every socket payload crosses the wire as JSON, so dates are ISO strings.
 */

export type PresenceState = "online" | "away" | "busy" | "offline";

export interface MessageDTO {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string | null;
  clientMsgId: string;
  kind: "TEXT" | "SYSTEM";
  body: string;
  meta: Record<string, unknown> | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface ParticipantDTO {
  id: string;
  name: string;
  image: string | null;
}

export interface ConversationSummaryDTO {
  id: string;
  kind: "CHANNEL" | "GROUP" | "DM" | "SELF";
  name: string;
  visibility: "PUBLIC" | "PRIVATE";
  isAnnouncement: boolean;
  purpose: string | null;
  category: "PROJECT" | "DEPARTMENT" | "INTEREST" | "OTHER" | null;
  memberCount: number;
  /** Other participants for DM / GROUP (empty for channels and SELF). */
  participants: ParticipantDTO[];
  lastSeq: number;
  lastReadSeq: number;
  unread: number;
  pinned: boolean;
  myRole: "ADMIN" | "MEMBER";
  archived: boolean;
  lastMessage: { body: string; senderId: string | null; senderName: string | null; createdAt: string; deleted: boolean } | null;
  lastMessageAt: string | null;
}

export interface ReceiptDTO {
  conversationId: string;
  userId: string;
  lastReadSeq: number;
  lastDeliveredSeq: number;
}

/** Server → client events. */
export interface ServerToClientEvents {
  "message:new": (m: MessageDTO) => void;
  "message:updated": (m: MessageDTO) => void;
  "receipt:updated": (r: ReceiptDTO) => void;
  typing: (t: { conversationId: string; userId: string; typing: boolean }) => void;
  "presence:changed": (p: { userId: string; state: PresenceState }) => void;
  /** The conversation was created, renamed, archived, or my membership/pin changed: refetch the summary. */
  "conversation:changed": (c: { conversationId: string }) => void;
  /** I was removed from (or left) a conversation. */
  "conversation:removed": (c: { conversationId: string }) => void;
  "session:revoked": () => void;
  /** Sent once rooms are joined after connecting; clients sync missed messages after this. */
  ready: () => void;
}

export type Ack<T> = (res: { ok: true; data: T } | { ok: false; error: string }) => void;

/** Client → server events. */
export interface ClientToServerEvents {
  "message:send": (input: { conversationId: string; clientMsgId: string; body: string }, ack: Ack<MessageDTO>) => void;
  "message:read": (input: { conversationId: string; seq: number }) => void;
  "message:delivered": (input: { conversationId: string; seq: number }) => void;
  "typing:set": (input: { conversationId: string; typing: boolean }) => void;
  "presence:set": (input: { state: Exclude<PresenceState, "offline"> }) => void;
  "presence:query": (input: { userIds: string[] }, ack: Ack<Record<string, PresenceState>>) => void;
  sync: (input: { conversations: { id: string; afterSeq: number }[] }, ack: Ack<MessageDTO[]>) => void;
}

export const MAX_MESSAGE_LENGTH = 10_000;

export const conversationRoom = (id: string) => `conv:${id}`;
export const userRoom = (id: string) => `user:${id}`;
export const workspaceRoom = (id: string) => `ws:${id}`;
