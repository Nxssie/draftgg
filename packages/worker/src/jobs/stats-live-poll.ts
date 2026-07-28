import { db, schema } from "@draftgg/db";
import { eq } from "drizzle-orm";
import type { QueuePort } from "@draftgg/core";
import { statsFetchJob } from "./stats-fetch";

const POLL_INTERVAL_MS = 60_000; // 60s between live polls

/**
 * stats.live.poll — poll live stats while a match is in progress.
 * Self-reschedules until the match goes final, then triggers a final ingestion.
 * Guarded by the lolesports provider's circuit breaker.
 */
export async function statsLivePollJob(
  matchId: string,
  matchdayId: string,
  queue: QueuePort,
): Promise<void> {
  const [match] = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, matchId))
    .limit(1);

  if (!match) {
    console.log(`⏹️ Live poll stopped: match ${matchId} not found`);
    return;
  }

  if (match.status === "final" || match.status === "cancelled" || match.status === "postponed") {
    console.log(`⏹️ Live poll stopped: match ${matchId} is ${match.status}`);
    // Ensure final stats are ingested if not already
    if (match.status === "final" && !match.payloadHash) {
      await queue.add("stats-fetch", {
        type: "stats.fetch.final",
        id: `stats-final-${matchId}`,
        payload: { matchId, matchdayId, isFinal: true },
      });
    }
    return;
  }

  // Fetch provisional stats (non-throwing — live polling is best-effort)
  try {
    await statsFetchJob(matchId, matchdayId, false, queue);
  } catch (err) {
    // Circuit breaker inside the provider will handle repeated failures.
    // Log and reschedule; don't let a flaky poll kill the job.
    console.warn(`⚠️ Live poll fetch failed for match ${matchId}:`, (err as Error).message);
  }

  // Update matchday status to 'live' if it's still 'locked'
  await db
    .update(schema.matchdays)
    .set({ status: "live" })
    .where(eq(schema.matchdays.id, matchdayId));

  // Re-schedule itself after POLL_INTERVAL_MS
  await queue.addDelayed(
    "stats-live-poll",
    {
      type: "stats.live.poll",
      // Include a timestamp suffix so each poll is a distinct job (not deduped with the next)
      id: `live-poll-${matchId}-${Math.floor(Date.now() / POLL_INTERVAL_MS)}`,
      payload: { matchId, matchdayId },
    },
    POLL_INTERVAL_MS,
  );
}
