import Redis from "ioredis";
import type { KvStorePort } from "@draftgg/core";

/** Redis-backed KvStorePort — persists state across worker restarts/redeploys. */
export class RedisKvStore implements KvStorePort {
  constructor(private readonly redis: Redis) {}

  async get(key: string): Promise<number | null> {
    const value = await this.redis.get(key);
    return value === null ? null : Number(value);
  }

  async set(key: string, value: number, ttlMs: number): Promise<void> {
    await this.redis.set(key, value, "PX", ttlMs);
  }
}
