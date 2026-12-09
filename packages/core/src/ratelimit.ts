import { DomainError } from "./errors";

/** Counts requests per key in a fixed window. Implemented over Redis by the realtime bus; none in tests. */
export interface RateLimiter {
  /** Adds one hit; returns how many hits the key has in the current window. */
  hit(key: string, windowSec: number): Promise<number>;
}

const holder = globalThis as unknown as { __teamhubRateLimiter?: RateLimiter };

export function setRateLimiter(limiter: RateLimiter): void {
  holder.__teamhubRateLimiter = limiter;
}

export class RateLimitError extends DomainError {
  constructor() {
    super("You're doing that too often. Wait a moment and try again.", "INVALID");
    this.name = "RateLimitError";
  }
}

/** Throws RateLimitError past `max` hits per window. Fails open if the limiter is down. */
export async function rateLimit(key: string, max: number, windowSec = 60): Promise<void> {
  const limiter = holder.__teamhubRateLimiter;
  if (!limiter) return;
  let n: number;
  try {
    n = await limiter.hit(key, windowSec);
  } catch {
    return;
  }
  if (n > max) throw new RateLimitError();
}
