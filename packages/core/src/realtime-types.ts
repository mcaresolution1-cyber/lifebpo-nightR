/**
 * Client-safe types shared by the web client, the realtime service and core.
 * Every socket payload crosses the wire as JSON, so dates are ISO strings.
 */

import type { MentionSet, RichDoc } from "./content";

export type PresenceState = "online" | "away" | "busy" | "offline";

export type ScanStatusDTO = "PENDING" | "CLEAN" | "INFECTED" | "FAILED" | "SKIPPED";

export interface AttachmentDTO {
  id: string;
  conversationId: string;
  messageId: string | null;
  uploaderId: string;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  hasThumb: boolean;
  /** Files can be opened only when CLEAN (or SKIPPED where scanning is turned off). */
  status: ScanStatusDTO;
  createdAt: string;
}

export interface ReactionDTO {
  emoji: string;
  userIds: string[];
}

export interface QuotedDTO {
  id: string;
  senderId: string | null;
  /** First 300 characters of the quoted message's text. */
  body: string;
  deleted: boolean;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string | null;
  clientMsgId: string;
  kind: "TEXT" | "SYSTEM";
  /** Plain text (always present). */
  body: string;
  /** Rich text document, or null when the message is plain text. */
  content: RichDoc | null;
  meta: Record<string, unknown> | null;
  /** Thread root id for replies; null for messages in the main timeline. */
  parentId: string | null;
  replyCount: number;
  lastReplyAt: string | null;
  quoted: QuotedDTO | null;
  forwardedFrom: { senderId: string | null; senderName: string | null; createdAt: string } | null;
  reactions: ReactionDTO[];
  mentions: MentionSet;
  attachments: AttachmentDTO[];
  pinned: { byId: string; at: string } | null;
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
  /** Unread messages in the main timeline (thread replies and my own messages are not counted). */
  unread: number;
  /** Unread messages that mention me, @channel or @all. */
  mentions: number;
  pinned: boolean;
  myRole: "ADMIN" | "MEMBER";
  /** My notification level for this chat. DEFAULT: everything in DMs and groups, mentions only in channels. */
  notifyLevel: NotifyLevelDTO;
  /** While muted, only direct @mentions of me notify. */
  mutedUntil: string | null;
  archived: boolean;
  lastMessage: { body: string; senderId: string | null; senderName: string | null; createdAt: string; deleted: boolean } | null;
  lastMessageAt: string | null;
}

export type NotifyLevelDTO = "DEFAULT" | "ALL" | "MENTIONS" | "NONE";

export interface CustomStatusDTO {
  emoji: string | null;
  text: string | null;
  /** null: until cleared. */
  expiresAt: string | null;
}

/** A notification for one of my devices: shown as a desktop notification / sound when the app is open. */
export interface NotificationDTO {
  messageId: string;
  conversationId: string;
  threadId: string | null;
  kind: "mention" | "direct" | "message" | "thread";
  title: string;
  body: string;
  /** App path to open, e.g. /w/demo/c/<id>?msg=<id>. */
  url: string;
}

export interface NotificationPrefsDTO {
  desktop: boolean;
  sound: string;
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  dndDays: number[];
  dndUntil: string | null;
  emailDigest: "OFF" | "HOURLY" | "DAILY";
  watchUserIds: string[];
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
  /** `threadId` is set when typing a reply in a thread. */
  typing: (t: { conversationId: string; threadId: string | null; userId: string; typing: boolean }) => void;
  "presence:changed": (p: { userId: string; state: PresenceState }) => void;
  /** The conversation was created, renamed, archived, or my membership/pin changed: refetch the summary. */
  "conversation:changed": (c: { conversationId: string }) => void;
  /** I was removed from (or left) a conversation. */
  "conversation:removed": (c: { conversationId: string }) => void;
  "session:revoked": () => void;
  /** One of my unsent uploads finished processing (scan result, thumbnail). */
  "attachment:updated": (a: AttachmentDTO) => void;
  /** My favorites changed on another device. */
  "favorites:changed": (p: Record<string, never>) => void;
  /** Something I should be told about (mention, direct message, thread reply). Not sent during Do Not Disturb. */
  notification: (n: NotificationDTO) => void;
  /** A coworker's custom status changed (sent to their workspaces). */
  "status:changed": (s: { userId: string; status: CustomStatusDTO | null }) => void;
  /** My notification preferences changed on another device. */
  "prefs:changed": (p: NotificationPrefsDTO) => void;
  /** Sent once rooms are joined after connecting; clients sync missed messages after this. */
  ready: () => void;
}

export interface SendMessagePayload {
  conversationId: string;
  clientMsgId: string;
  /** Plain text. Ignored when `content` is given. */
  body?: string;
  content?: RichDoc;
  /** Reply in the thread of this message. */
  parentId?: string;
  /** Reply with a quote of this message. */
  quotedId?: string;
  /** Uploaded files to attach (uploaded by me to this conversation and not yet sent). */
  attachmentIds?: string[];
}

export type Ack<T> = (res: { ok: true; data: T } | { ok: false; error: string }) => void;

/** Client → server events. */
export interface ClientToServerEvents {
  "message:send": (input: SendMessagePayload, ack: Ack<MessageDTO>) => void;
  "message:read": (input: { conversationId: string; seq: number }) => void;
  "message:delivered": (input: { conversationId: string; seq: number }) => void;
  "typing:set": (input: { conversationId: string; threadId?: string | null; typing: boolean }) => void;
  "presence:set": (input: { state: Exclude<PresenceState, "offline"> }) => void;
  "presence:query": (input: { userIds: string[] }, ack: Ack<Record<string, PresenceState>>) => void;
  sync: (input: { conversations: { id: string; afterSeq: number }[] }, ack: Ack<MessageDTO[]>) => void;
}

export const MAX_MESSAGE_LENGTH = 10_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export const conversationRoom = (id: string) => `conv:${id}`;
export const userRoom = (id: string) => `user:${id}`;
export const workspaceRoom = (id: string) => `ws:${id}`;
