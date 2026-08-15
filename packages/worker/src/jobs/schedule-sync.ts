import { db, schema } from "@draftgg/db";
import { eq, and, sql, inArray } from "drizzle-orm";
import type { QueuePort } from "@draftgg/core";
import { syncCatalog } from "./catalog-sync";

const STATS_FETCH_DELAY_AFTER_END_MS = 15 * 60 * 1000; // 15 min after expected end
const ROSTER_SYNC_LEAD_MS = 60 * 60 * 1000; // 1h before each matchday lock

/**
 * schedule.sync — wire up delayed jobs for all upcoming and live matches.
 * Does NOT yet fetch the schedule from providers (that requires Leaguepedia
 * normalization per-split, to be implemented when real split data exists).
 * What it DOES do:
 *  - Enqueue delayed lineup-lock jobs for 'open' matchdays approaching their lockAt.
 *  - Enqueue stats-fetch (final) for 'live' matches that may have ended.
 *  - Enqueue stats-live-poll for matches currently in progress.
 *  - Advance matchday statuses: draft → open when lockAt is in the future.
 */
export async function scheduleSyncJob(queue: QueuePort): Promise<void> {
  console.log("📅 Running schedule.sync...");

  // Seed catalog from lolesports API before processing existing data
  await syncCatalog(queue);

  const now = Math.floor(Date.now() / 1000);
  let queued = 0;

  // ── Activate draft matchdays whose lock is in the future ───────────────
  await db
    .update(schema.matchdays)
    .set({ status: "open" })
    .where(and(eq(schema.matchdays.status, "draft"), sql`${schema.matchdays.lockAt} > ${now}`));

  // ── Draft matchdays whose lock already passed (e.g. worker was down) ──
  // skip straight to locked instead of sitting in a permanently-draftable state.
  await db
    .update(schema.matchdays)
    .set({ status: "locked" })
    .where(and(eq(schema.matchdays.status, "draft"), sql`${schema.matchdays.lockAt} <= ${now}`));

  // ── Seed prices for unpriced upcoming matchdays ────────────────────────
  // price.recalc is normally chained from the PREVIOUS matchday's finalize,
  // so a split's first gameweek — or any matchday adopted mid-season whose
  // predecessor never went through finalize — would otherwise never get priced.
  const firstGameweeks = await db
    .select({ id: schema.matchdays.id })
    .from(schema.matchdays)
    .where(inArray(schema.matchdays.status, ["draft", "open"]));

  for (const md of firstGameweeks) {
    const [existingPrice] = await db
      .select({ playerId: schema.playerPrices.playerId })
      .from(schema.playerPrices)
      .where(eq(schema.playerPrices.matchdayId, md.id))
      .limit(1);
    if (existingPrice) continue;

    await queue.add("price-recalc", {
      type: "price.recalc",
      id: `price-recalc-seed-${md.id}`,
      payload: { nextMatchdayId: md.id, fromMatchdayId: null },
    });
    queued++;
  }

  // ── Enqueue lineup-lock for open matchdays approaching their lockAt ────
  const openMatchdays = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.status, "open"));

  for (const md of openMatchdays) {
    const lockDelay = Math.max(0, md.lockAt * 1000 - Date.now());
    await queue.addDelayed(
      "lineup-lock",
      {
        type: "lineup.lock",
        id: `lineup-lock-${md.id}`,
        payload: { matchdayId: md.id },
      },
      lockDelay,
    );
    queued++;

    // Refresh rosters shortly before lock so last-minute transfers/subs are reflected.
    const rosterSyncDelay = Math.max(0, lockDelay - ROSTER_SYNC_LEAD_MS);
    await queue.addDelayed(
      "roster-sync",
      {
        type: "roster.sync",
        id: `roster-sync-pre-lock-${md.id}`,
        payload: {},
      },
      rosterSyncDelay,
    );
    queued++;
  }

  // ── Enqueue stats-fetch (final) for matches that should be done ────────
  // Matches with status 'live'/'in_progress' whose endedAt is in the past
  // or whose startedAt was >4h ago (safety net for missing end signal)
  const stalledMatches = await db
    .select()
    .from(schema.matches)
    .where(
      and(
        sql`${schema.matches.status} IN ('live', 'in_progress')`,
        sql`${schema.matches.startedAt} < ${now - 4 * 3600}`,
      ),
    );

  for (const match of stalledMatches) {
    const delay = STATS_FETCH_DELAY_AFTER_END_MS;
    // A previous attempt may have permanently failed (e.g. provider circuit
    // breaker) and still be lingering in Redis under this same fixed id —
    // clear it first so this retry isn't silently deduplicated away.
    await queue.removeJob("stats-fetch", `stats-final-${match.id}`);
    await queue.addDelayed(
      "stats-fetch",
      {
        type: "stats.fetch.final",
        id: `stats-final-${match.id}`,
        payload: { matchId: match.id, matchdayId: match.matchdayId, isFinal: true },
      },
      delay,
    );
    queued++;
  }

  // ── Enqueue final stats fetch for 'upcoming' matches whose time has passed ─
  // Runs before the live-match poll below so matches flipped to 'live' here
  // are included in this same run's poll enqueue, not delayed a full cycle.
  const overdueMatches = await db
    .select()
    .from(schema.matches)
    .where(
      and(
        eq(schema.matches.status, "upcoming"),
        sql`${schema.matches.startedAt} IS NOT NULL AND ${schema.matches.startedAt} < ${now - 7200}`,
      ),
    );

  for (const match of overdueMatches) {
    // Mark as live so it gets picked up by the live poll
    await db
      .update(schema.matches)
      .set({ status: "live" })
      .where(eq(schema.matches.id, match.id));

    await db
      .update(schema.matchdays)
      .set({ status: "live" })
      .where(eq(schema.matchdays.id, match.matchdayId));
    queued++;
  }

  // ── Ensure live matches are being polled ───────────────────────────────
  const liveMatches = await db
    .select()
    .from(schema.matches)
    .where(sql`${schema.matches.status} IN ('live', 'in_progress')`);

  for (const match of liveMatches) {
    // Add with deduplication: if a poll job already exists for this tick, skip
    await queue.add("stats-live-poll", {
      type: "stats.live.poll",
      id: `live-poll-${match.id}-${Math.floor(Date.now() / (60 * 1000))}`,
      payload: { matchId: match.id, matchdayId: match.matchdayId },
    });
    queued++;
  }

  console.log(`📅 schedule.sync done — ${queued} jobs enqueued`);
}
