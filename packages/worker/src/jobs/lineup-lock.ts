import { db, schema } from "@draftgg/db";
import { eq, and } from "drizzle-orm";

/**
 * lineup.lock — freeze all draft lineups for a matchday at lock time.
 * Idempotent: locking an already-locked lineup is a no-op.
 * Also advances the matchday status from 'open' → 'locked'.
 */
export async function lineupLockJob(matchdayId: string): Promise<void> {
  console.log(`🔒 Locking lineups for matchday ${matchdayId}...`);

  const now = Math.floor(Date.now() / 1000);

  // Lock all draft lineups
  const result = await db
    .update(schema.lineups)
    .set({ status: "locked", lockedAt: now })
    .where(
      and(eq(schema.lineups.matchdayId, matchdayId), eq(schema.lineups.status, "draft")),
    )
    .returning({ id: schema.lineups.id });

  // Advance matchday status
  await db
    .update(schema.matchdays)
    .set({ status: "locked" })
    .where(
      and(
        eq(schema.matchdays.id, matchdayId),
        // Only advance from 'open'; don't overwrite 'live'/'settling'/'finalized'
        eq(schema.matchdays.status, "open"),
      ),
    );

  console.log(`🔒 Locked ${result.length} lineups for matchday ${matchdayId}`);
}
