import type { ServerToClientEvents } from "./realtime-types";

type EventName = keyof ServerToClientEvents;
type Payload<E extends EventName> = Parameters<ServerToClientEvents[E]>[0];

/**
 * Delivers realtime events. The web app and worker use a Redis emitter; the realtime service uses its
 * Socket.IO server. Core calls it after a change is committed, so clients never see uncommitted state.
 */
export interface RealtimePublisher {
  toConversation<E extends EventName>(conversationId: string, event: E, payload: Payload<E>): void;
  toUsers<E extends EventName>(userIds: string[], event: E, payload: Payload<E>): void;
  /** Everyone connected to these workspaces. */
  toWorkspaces<E extends EventName>(workspaceIds: string[], event: E, payload: Payload<E>): void;
  /** Subscribe these users' connected sockets to a conversation room (after they join it). */
  joinConversation(userIds: string[], conversationId: string): void;
  /** Unsubscribe these users' sockets (after they leave or are removed). */
  leaveConversation(userIds: string[], conversationId: string): void;
}

export const noopPublisher: RealtimePublisher = {
  toConversation() {},
  toUsers() {},
  toWorkspaces() {},
  joinConversation() {},
  leaveConversation() {},
};

// Kept on globalThis: a bundler may load this module more than once (e.g. Next.js instrumentation vs. routes),
// and every copy must share the publisher configured at startup.
const holder = globalThis as unknown as { __teamhubRealtimePublisher?: RealtimePublisher };

export function setRealtimePublisher(publisher: RealtimePublisher): void {
  holder.__teamhubRealtimePublisher = publisher;
}

export function realtime(): RealtimePublisher {
  return holder.__teamhubRealtimePublisher ?? noopPublisher;
}

/** Test helper: records every published event. */
export function createRecordingPublisher() {
  const events: { target: string; event: string; payload: unknown }[] = [];
  const publisher: RealtimePublisher = {
    toConversation: (id, event, payload) => void events.push({ target: `conv:${id}`, event, payload }),
    toUsers: (ids, event, payload) => ids.forEach((id) => events.push({ target: `user:${id}`, event, payload })),
    toWorkspaces: (ids, event, payload) => ids.forEach((id) => events.push({ target: `ws:${id}`, event, payload })),
    joinConversation: (ids, conv) => ids.forEach((id) => events.push({ target: `user:${id}`, event: "join", payload: conv })),
    leaveConversation: (ids, conv) => ids.forEach((id) => events.push({ target: `user:${id}`, event: "leave", payload: conv })),
  };
  return { publisher, events };
}
