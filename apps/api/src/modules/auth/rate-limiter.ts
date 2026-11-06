import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Count one attempt against `key` in a fixed window. */
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
  reset(key: string): Promise<void>;
}

/** Keys may contain emails: store only a hash in Redis (no personal data in the cache). */
export function rateKey(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("base64url").slice(0, 32);
}

// Atomic INCR + set expiry on first hit; returns [count, ttlMs].
const LUA = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {c, ttl}`;

export class RedisRateLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
  ) {}
  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const [count, ttlMs] = (await this.redis.eval(LUA, 1, `${this.prefix}:${key}`, String(windowSeconds * 1000))) as [
      number,
      number,
    ];
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
    };
  }
  async reset(key: string): Promise<void> {
    await this.redis.del(`${this.prefix}:${key}`);
  }
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const t = this.now();
    let e = this.hits.get(key);
    if (!e || e.resetAt <= t) {
      e = { count: 0, resetAt: t + windowSeconds * 1000 };
      this.hits.set(key, e);
    }
    e.count += 1;
    return {
      allowed: e.count <= limit,
      remaining: Math.max(0, limit - e.count),
      retryAfterSeconds: Math.max(1, Math.ceil((e.resetAt - t) / 1000)),
    };
  }
  async reset(key: string): Promise<void> {
    this.hits.delete(key);
  }
}
