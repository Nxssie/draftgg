import { db, schema } from "@draftgg/db";
import { eq, and, sql } from "drizzle-orm";
import type { QueuePort } from "@draftgg/core";

/**
 * scoring.finalize — settle a matchday after the correction window expires.
 * Flow: settling → finalized → enqueue price.recalc for next matchday.
 * Idempotent: already-finalized matchdays are skipped.
 * If some matches are still not final, re-queues itself in 30 min.
 */
export async function scoringFinalizeJob(matchdayId: string, queue: QueuePort): Promise<void> {
  console.log(`🏁 scoring.finalize: checking matchday ${matchdayId}...`);

  const [matchday] = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.id, matchdayId))
    .limit(1);

  if (!matchday) {
    console.warn(`⚠️ scoring.finalize: matchday ${matchdayId} not found`);
    return;
  }

  if (matchday.status === "finalized") {
    console.log(`⏭️ Matchday ${matchdayId} already finalized`);
    return;
  }

  // Check for any match that is still in flight
  const pending = await db
    .select({ id: schema.matches.id })
    .from(schema.matches)
    .where(
      and(
        eq(schema.matches.matchdayId, matchdayId),
        sql`${schema.matches.status} NOT IN ('final', 'cancelled', 'postponed')`,
      ),
    )
    .limit(1);

  if (pending.length > 0) {
    console.log(`⏳ Matchday ${matchdayId} still has pending matches — re-checking in 30 min`);
    await queue.addDelayed(
      "scoring-finalize",
      {
        type: "scoring.finalize",
        id: `scoring-finalize-${matchdayId}-retry-${Math.floor(Date.now() / 60_000)}`,
        payload: { matchdayId },
      },
      30 * 60 * 1000,
    );
    return;
  }

  // All matches settled — mark matchday finalized
  await db
    .update(schema.matchdays)
    .set({ status: "finalized" })
    .where(eq(schema.matchdays.id, matchdayId));

  console.log(`✅ Matchday ${matchdayId} finalized`);

  // Find next matchday in the same split (by gameweekNumber)
  const [nextMatchday] = await db
    .select({ id: schema.matchdays.id })
    .from(schema.matchdays)
    .where(
      and(
        eq(schema.matchdays.splitId, matchday.splitId),
        sql`${schema.matchdays.gameweekNumber} > ${matchday.gameweekNumber}`,
      ),
    )
    .orderBy(schema.matchdays.gameweekNumber)
    .limit(1);

  if (nextMatchday) {
    await queue.add("price-recalc", {
      type: "price.recalc",
      id: `price-recalc-${nextMatchday.id}`,
      payload: { nextMatchdayId: nextMatchday.id, fromMatchdayId: matchdayId },
    });
    console.log(`💰 Enqueued price.recalc for next matchday ${nextMatchday.id}`);
  } else {
    console.log(`ℹ️ No next matchday found in split — prices will be set when schedule.sync creates it`);
  }
}
