export * from "./jobs";
import { Emitter } from "@socket.io/redis-emitter";
import {
  conversationRoom,
  type RateLimiter,
  type RealtimePublisher,
  type ServerToClientEvents,
  userRoom,
  workspaceRoom,
} from "@teamhub/core";
import { Redis } from "ioredis";
import type { Server } from "socket.io";

/**
 * Publisher for processes that are not the socket server (web app, worker): events go through Redis
 * to every realtime node via the Socket.IO Redis adapter protocol.
 */
export function createEmitterPublisher(redisUrl: string): { publisher: RealtimePublisher; close: () => Promise<void> } {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 2, lazyConnect: false });
  redis.on("error", (e) => console.error("[realtime-bus] redis error:", e.message));
  const emitter = new Emitter<ServerToClientEvents>(redis);
  const publisher: RealtimePublisher = {
    toConversation(id, event, payload) {
      (emitter.to(conversationRoom(id)).emit as (e: string, p: unknown) => void)(event, payload);
    },
    toUsers(ids, event, payload) {
      if (ids.length) (emitter.to(ids.map(userRoom)).emit as (e: string, p: unknown) => void)(event, payload);
    },
    toWorkspaces(ids, event, payload) {
      if (ids.length) (emitter.to(ids.map(workspaceRoom)).emit as (e: string, p: unknown) => void)(event, payload);
    },
    joinConversation(ids, conversationId) {
      if (ids.length) emitter.in(ids.map(userRoom)).socketsJoin(conversationRoom(conversationId));
    },
    leaveConversation(ids, conversationId) {
      if (ids.length) emitter.in(ids.map(userRoom)).socketsLeave(conversationRoom(conversationId));
    },
  };
  return { publisher, close: async () => void (await redis.quit()) };
}

/** Publisher inside the realtime service itself (the Redis adapter fans out to other nodes). */
export function createServerPublisher(io: Server): RealtimePublisher {
  return {
    toConversation(id, event, payload) {
      (io.to(conversationRoom(id)).emit as (e: string, p: unknown) => boolean)(event, payload);
    },
    toUsers(ids, event, payload) {
      if (ids.length) (io.to(ids.map(userRoom)).emit as (e: string, p: unknown) => boolean)(event, payload);
    },
    toWorkspaces(ids, event, payload) {
      if (ids.length) (io.to(ids.map(workspaceRoom)).emit as (e: string, p: unknown) => boolean)(event, payload);
    },
    joinConversation(ids, conversationId) {
      if (ids.length) io.in(ids.map(userRoom)).socketsJoin(conversationRoom(conversationId));
    },
    leaveConversation(ids, conversationId) {
      if (ids.length) io.in(ids.map(userRoom)).socketsLeave(conversationRoom(conversationId));
    },
  };
}

/** Fixed-window request counter in Redis, shared by every web instance. */
export function createRedisRateLimiter(redisUrl: string): { limiter: RateLimiter; close: () => Promise<void> } {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on("error", (e) => console.error("[rate-limit] redis error:", e.message));
  const limiter: RateLimiter = {
    async hit(key, windowSec) {
      const k = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
      const [[, n]] = (await redis
        .multi()
        .incr(k)
        .expire(k, windowSec + 1)
        .exec()) as [[Error | null, number]];
      return n;
    },
  };
  return { limiter, close: async () => void (await redis.quit()) };
}
