/**
 * KvStorePort — minimal key/value store with TTL.
 * In-memory implementation for tests/dev; Redis-backed for production, so
 * state that must survive a process restart (e.g. a rate-limit cooldown)
 * doesn't reset every time the worker redeploys.
 */
export interface KvStorePort {
  get(key: string): Promise<number | null>;
  set(key: string, value: number, ttlMs: number): Promise<void>;
}

export class InMemoryKvStore implements KvStorePort {
  private entries = new Map<string, { value: number; expiresAt: number }>();

  async get(key: string): Promise<number | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: number, ttlMs: number): Promise<void> {
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
}
