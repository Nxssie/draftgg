import type { Context } from "hono";

/**
 * Per-IP rate limit + short cache for the free-text player lookup (search any
 * Riot ID, /api/lookup/*). Unlike every other Riot-triggering route — which
 * is keyed to an already-known puuid (force-update-limit.ts's 5-min-per-puuid
 * window, or a route gated behind an existing personal_matches row) — this one
 * resolves an arbitrary gameName#tagLine typed by anyone: unbounded
 * cardinality, so it needs its own per-IP bucket rather than reusing that
 * limiter. In-memory, same philosophy as force-update-limit.ts: a single
 * instance owns the limit and a restart merely resets the window — abuse
 * mitigation, not a security boundary. The process-wide RiotRateLimiter
 * (client.ts) still serializes the underlying Riot calls regardless.
 */
const LOOKUP_WINDOW_MS = 5 * 60 * 1000;
const LOOKUP_MAX = 8;

const callsByIp = new Map<string, number[]>(); // ip → epoch ms of recent lookups

/** Cloudflare Tunnel sets cf-connecting-ip; "unknown" buckets local dev together. */
export function clientIp(c: Context): string {
  return (
    c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown"
  );
}

/** Records a lookup attempt for this IP; returns whether it's allowed and, if not, the wait. */
export function tryLookup(ip: string): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const calls = (callsByIp.get(ip) ?? []).filter((t) => now - t < LOOKUP_WINDOW_MS);

  if (calls.length >= LOOKUP_MAX) {
    callsByIp.set(ip, calls);
    return { ok: false, retryAfterSec: Math.ceil((calls[0] + LOOKUP_WINDOW_MS - now) / 1000) };
  }

  calls.push(now);
  callsByIp.set(ip, calls);
  return { ok: true, retryAfterSec: 0 };
}

/**
 * Plain TTL cache so a page reload or React double-effect doesn't double-spend
 * the rate limit or double-hit Riot for the same query. Not persistence —
 * gone on restart, never touches Postgres.
 */
class TtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();

  constructor(private readonly ttlMs: number) {}

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

const LOOKUP_CACHE_TTL_MS = 60_000;

/** A TTL cache with the given lifetime; callers choose the window. */
export function createTtlCache<T>(ttlMs: number): TtlCache<T> {
  return new TtlCache<T>(ttlMs);
}

export function createLookupCache<T>(): TtlCache<T> {
  return createTtlCache<T>(LOOKUP_CACHE_TTL_MS);
}
