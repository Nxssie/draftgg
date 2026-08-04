import { db, schema } from "@draftgg/db";
import { eq, and, inArray, desc, sql } from "drizzle-orm";
import { computeRelativePrices, relativePricingPolicy } from "@draftgg/core";

const FORM_WINDOW = 3; // recent finalized matchdays used for form calculation

/**
 * price.recalc — recompute player prices for the next matchday using recent scores.
 * Idempotent: re-running produces the same result for the same inputs.
 * Called by scoring.finalize once the previous matchday is settled.
 */
export async function priceRecalcJob(
  nextMatchdayId: string,
  fromMatchdayId: string | null,
): Promise<void> {
  console.log(`💰 Running price.recalc for matchday ${nextMatchdayId}...`);

  // Resolve game from the next matchday's split → esports league
  const [nextMatchday] = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.id, nextMatchdayId))
    .limit(1);
  if (!nextMatchday) {
    console.warn(`⚠️ price.recalc: matchday ${nextMatchdayId} not found`);
    return;
  }

  const [split] = await db
    .select()
    .from(schema.splits)
    .where(eq(schema.splits.id, nextMatchday.splitId))
    .limit(1);
  if (!split) return;

  const [esLeague] = await db
    .select()
    .from(schema.leagues)
    .where(eq(schema.leagues.id, split.leagueId))
    .limit(1);
  if (!esLeague) return;

  const { gameId } = esLeague;

  // All players for this game
  const players = await db
    .select({ id: schema.players.id })
    .from(schema.players)
    .where(eq(schema.players.gameId, gameId));

  if (players.length === 0) {
    console.log(`💰 No players for game ${gameId} — run roster.sync first`);
    return;
  }

  const playerIds = players.map((p) => p.id);

  // Most recent finalized matchdays for form window
  const recentMatchdays = await db
    .select({ id: schema.matchdays.id })
    .from(schema.matchdays)
    .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
    .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
    .where(
      and(
        eq(schema.leagues.gameId, gameId),
        eq(schema.matchdays.status, "finalized"),
      ),
    )
    .orderBy(desc(schema.matchdays.lockAt))
    .limit(FORM_WINDOW);

  const recentIds = recentMatchdays.map((m) => m.id);

  // Bulk-fetch recent scores
  const recentScores =
    recentIds.length > 0
      ? await db
          .select({
            playerId: schema.playerGameweekScores.playerId,
            points: schema.playerGameweekScores.points,
          })
          .from(schema.playerGameweekScores)
          .where(inArray(schema.playerGameweekScores.matchdayId, recentIds))
      : [];

  const scoresByPlayer = new Map<string, number[]>();
  for (const row of recentScores) {
    const list = scoresByPlayer.get(row.playerId) ?? [];
    list.push(row.points);
    scoresByPlayer.set(row.playerId, list);
  }

  // Bulk-fetch current prices from the previous matchday
  const currentPrices = new Map<string, number>();
  if (fromMatchdayId) {
    const rows = await db
      .select({ playerId: schema.playerPrices.playerId, price: schema.playerPrices.price })
      .from(schema.playerPrices)
      .where(
        and(
          inArray(schema.playerPrices.playerId, playerIds),
          eq(schema.playerPrices.matchdayId, fromMatchdayId),
        ),
      );
    for (const row of rows) currentPrices.set(row.playerId, row.price);
  }

  // Season-long scores (last 365 days) — seed players without a prior price
  // from their yearly performance instead of a flat base price.
  const yearAgo = Math.floor(Date.now() / 1000) - 365 * 86400;
  const seasonScores = await db
    .select({
      playerId: schema.playerGameweekScores.playerId,
      points: schema.playerGameweekScores.points,
    })
    .from(schema.playerGameweekScores)
    .innerJoin(schema.matchdays, eq(schema.playerGameweekScores.matchdayId, schema.matchdays.id))
    .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
    .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
    .where(
      and(
        eq(schema.leagues.gameId, gameId),
        eq(schema.matchdays.status, "finalized"),
        sql`${schema.matchdays.lockAt} >= ${yearAgo}`,
      ),
    );

  const seasonByPlayer = new Map<string, number[]>();
  for (const row of seasonScores) {
    const list = seasonByPlayer.get(row.playerId) ?? [];
    list.push(row.points);
    seasonByPlayer.set(row.playerId, list);
  }

  // Compute new prices (pure function in core): each player's price is their
  // percentile rank within this game's pool, mapped onto [floor, ceiling].
  // currentPrice is bookkeeping only (previousPrice), not an input to price.
  const input = playerIds.map((id) => ({
    playerId: id,
    currentPrice: currentPrices.get(id) ?? null,
    recentScores: scoresByPlayer.get(id) ?? [],
    seasonScores: seasonByPlayer.get(id) ?? [],
  }));

  const newPrices = computeRelativePrices(input, relativePricingPolicy, nextMatchdayId);

  // Batch upsert
  await db
    .insert(schema.playerPrices)
    .values(
      newPrices.map((p) => ({
        playerId: p.playerId,
        matchdayId: p.matchdayId,
        price: p.price,
        previousPrice: p.previousPrice,
        computedAt: p.computedAt,
      })),
    )
    .onConflictDoUpdate({
      target: [schema.playerPrices.playerId, schema.playerPrices.matchdayId],
      set: {
        price: sql`excluded.price`,
        previousPrice: sql`excluded.previous_price`,
        computedAt: sql`excluded.computed_at`,
      },
    });

  console.log(`💰 price.recalc done: ${newPrices.length} prices set for matchday ${nextMatchdayId}`);
}
