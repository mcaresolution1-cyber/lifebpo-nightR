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

export interface PollOptionDTO {
  id: string;
  text: string;
  votes: number;
  /** Who voted for this option; always empty for anonymous polls. */
  voterIds: string[];
}

export interface PollDTO {
  question: string;
  multi: boolean;
  anonymous: boolean;
  closesAt: string | null;
  closedAt: string | null;
  options: PollOptionDTO[];
  /** Number of people who voted. */
  voters: number;
  /**
   * The viewer's own choices. Null when unknown: messages pushed to a whole conversation carry no viewer,
   * so for anonymous polls clients keep the value they already had.
   */
  myVotes: string[] | null;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string | null;
  clientMsgId: string;
  kind: "TEXT" | "SYSTEM" | "POLL" | "CALL";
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
  poll: PollDTO | null;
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
  /** Business icon key for channels and groups (see CONVERSATION_ICONS; null: the default icon). */
  icon: string | null;
  /** Name colour key for channels and groups (null: picked from the id). */
  color: "teal" | "blue" | "indigo" | "violet" | "pink" | "red" | "orange" | "amber" | "green" | null;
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
  /** Files can be previewed but not downloaded. */
  restrictDownload: boolean;
  /** Messages cannot be forwarded out of this chat. */
  restrictForward: boolean;
  /** Messages here are deleted after this many days (null: the workspace's setting). */
  retentionDays: number | null;
  lastMessage: {
    body: string;
    senderId: string | null;
    senderName: string | null;
    createdAt: string;
    deleted: boolean;
    /** An activity stamp ("Ali pinned a message"): it already names who did it. */
    system?: boolean;
  } | null;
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
  /** The message it is about; null for to-do assignments and reminders without one. */
  messageId: string | null;
  conversationId: string | null;
  threadId: string | null;
  kind: "mention" | "direct" | "message" | "thread" | "todo" | "reminder" | "call" | "workflow" | "crm" | "activity" | "shift";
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

export type TodoStatusDTO = "TODO" | "IN_PROGRESS" | "DONE";
export type TodoPriorityDTO = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface TodoDTO {
  id: string;
  /** Shared with this conversation's members; null for a personal to-do. */
  conversationId: string | null;
  sourceMessageId: string | null;
  title: string;
  description: string;
  assigneeId: string | null;
  createdById: string;
  dueAt: string | null;
  priority: TodoPriorityDTO;
  status: TodoStatusDTO;
  position: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoteSummaryDTO {
  id: string;
  conversationId: string;
  title: string;
  /** First characters of the text, for lists. */
  preview: string;
  createdById: string;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderDTO {
  id: string;
  /** Posted in this conversation when due; null for a personal reminder. */
  conversationId: string | null;
  messageId: string | null;
  text: string;
  repeat: "NONE" | "DAILY" | "WEEKDAYS" | "WEEKLY" | "MONTHLY";
  timezone: string;
  /** Null once a one-time reminder was delivered. */
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
}

export interface CallDTO {
  id: string;
  conversationId: string;
  kind: "AUDIO" | "VIDEO";
  startedById: string;
  startedAt: string;
  endedAt: string | null;
  /** People in the call right now. */
  participantIds: string[];
}

/** What a browser needs to join a call's media room. */
export interface CallJoinDTO {
  call: CallDTO;
  /** LiveKit server address for browsers (wss://…). */
  url: string;
  /** Short-lived access token for this person and this call only. */
  token: string;
  /** Whether I may manage this call (lower hands, mute people): the person who started it, or a workspace admin. */
  host: boolean;
}

export interface ReceiptDTO {
  conversationId: string;
  userId: string;
  lastReadSeq: number;
  lastDeliveredSeq: number;
}

/** Server → client events. */
export type OpsArea = "attendance" | "targets" | "workflows" | "monitoring" | "activity";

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
  /** Some of my sessions were signed out: each tab checks whether it is still signed in. */
  "session:check": () => void;
  /** One of my unsent uploads finished processing (scan result, thumbnail). */
  "attachment:updated": (a: AttachmentDTO) => void;
  /** My favorites changed on another device. */
  "favorites:changed": (p: Record<string, never>) => void;
  /** Something I should be told about (mention, direct message, thread reply). Not sent during Do Not Disturb. */
  notification: (n: NotificationDTO) => void;
  /** A CRM lead I may see changed (only its ID; refetch it). Sent only to people allowed to see the lead. */
  "crm:lead": (p: { leadId: string }) => void;
  /** A deal was closed or reopened: refresh the CRM leaderboard. */
  "crm:board": (p: Record<string, never>) => void;
  /** My CRM access changed (role, suspended, revoked, new code): re-check it. */
  "crm:access": (p: { state: "changed" }) => void;
  /** A coworker's custom status changed (sent to their workspaces). */
  "status:changed": (s: { userId: string; status: CustomStatusDTO | null }) => void;
  /** My notification preferences changed on another device. */
  "prefs:changed": (p: NotificationPrefsDTO) => void;
  /** A to-do was created or changed (to its conversation, or to the people a personal one belongs to). */
  "todo:changed": (p: { todo: TodoDTO }) => void;
  "todo:deleted": (p: { id: string; conversationId: string | null }) => void;
  /** A note was created, renamed or deleted in a conversation: refetch its list. */
  "note:changed": (p: { conversationId: string; noteId: string; deleted?: boolean }) => void;
  /** Edits to an open note (Yjs update, base64), from another editor. */
  "note:update": (p: { noteId: string; update: string }) => void;
  /** Who has the note open right now. */
  "note:editors": (p: { noteId: string; userIds: string[] }) => void;
  /** My reminders changed (created, delivered, deleted) on any device. */
  "reminders:changed": (p: Record<string, never>) => void;
  /** A call started, changed (people joined or left) or ended (call: null) in a conversation. */
  "call:updated": (p: { conversationId: string; call: CallDTO | null }) => void;
  /** Someone is calling me (direct and group chats). */
  "call:ring": (p: { call: CallDTO; fromName: string; title: string }) => void;
  /** The call's host muted my microphone. */
  "call:muted": (p: { callId: string; byUserId: string }) => void;
  /** Someone declined my call. */
  "call:declined": (p: { callId: string; userId: string }) => void;
  /** Attendance, targets or results changed in this workspace: refetch (the API applies each person's access). */
  "ops:changed": (p: { area: OpsArea }) => void;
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
  /** Open a note for editing: joins its room and returns the whole document (Yjs state, base64). */
  "note:open": (input: { noteId: string }, ack: Ack<{ state: string }>) => void;
  "note:close": (input: { noteId: string }) => void;
  /** Saves and shares an edit (Yjs update, base64). */
  "note:update": (input: { noteId: string; update: string }, ack: Ack<null>) => void;
}

export const MAX_MESSAGE_LENGTH = 10_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export const conversationRoom = (id: string) => `conv:${id}`;
export const userRoom = (id: string) => `user:${id}`;
export const workspaceRoom = (id: string) => `ws:${id}`;
export const noteRoom = (id: string) => `note:${id}`;
