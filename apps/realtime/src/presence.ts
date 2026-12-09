import type { PresenceState } from "@teamhub/core";
import type { Redis } from "ioredis";

/** Connection heartbeat: a socket counts as connected while its entry is younger than this. */
export const PRESENCE_TTL_MS = 90_000;
export const HEARTBEAT_MS = 30_000;

const connsKey = (userId: string) => `presence:conns:${userId}`;
const stateKey = (userId: string) => `presence:state:${userId}`;

/**
 * Presence in Redis, shared by every realtime node.
 * - presence:conns:<user> is a sorted set of socket ids scored by expiry; a crashed node's sockets expire.
 * - presence:state:<user> holds the chosen state (online / away / busy) while connected.
 */
export class Presence {
  constructor(private readonly redis: Redis) {}

  /** Registers a connection. Returns true when the user went from offline to online. */
  async connect(userId: string, socketId: string): Promise<boolean> {
    const wasOnline = await this.isConnected(userId);
    await this.redis.zadd(connsKey(userId), Date.now() + PRESENCE_TTL_MS, socketId);
    await this.redis.pexpire(connsKey(userId), PRESENCE_TTL_MS);
    if (!wasOnline) await this.redis.set(stateKey(userId), "online", "PX", PRESENCE_TTL_MS);
    return !wasOnline;
  }

  async heartbeat(userId: string, socketId: string): Promise<void> {
    await this.redis.zadd(connsKey(userId), Date.now() + PRESENCE_TTL_MS, socketId);
    await this.redis.pexpire(connsKey(userId), PRESENCE_TTL_MS);
    await this.redis.pexpire(stateKey(userId), PRESENCE_TTL_MS);
  }

  /** Removes a connection. Returns true when that was the user's last one (now offline). */
  async disconnect(userId: string, socketId: string): Promise<boolean> {
    await this.redis.zrem(connsKey(userId), socketId);
    const online = await this.isConnected(userId);
    if (!online) await this.redis.del(stateKey(userId));
    return !online;
  }

  async isConnected(userId: string): Promise<boolean> {
    await this.redis.zremrangebyscore(connsKey(userId), "-inf", Date.now());
    return (await this.redis.zcard(connsKey(userId))) > 0;
  }

  async setState(userId: string, state: Exclude<PresenceState, "offline">): Promise<void> {
    await this.redis.set(stateKey(userId), state, "PX", PRESENCE_TTL_MS);
  }

  async get(userIds: string[]): Promise<Record<string, PresenceState>> {
    const out: Record<string, PresenceState> = {};
    await Promise.all(
      userIds.map(async (id) => {
        if (!(await this.isConnected(id))) {
          out[id] = "offline";
          return;
        }
        const s = await this.redis.get(stateKey(id));
        out[id] = s === "away" || s === "busy" ? s : "online";
      }),
    );
    return out;
  }
}
