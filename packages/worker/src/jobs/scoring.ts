import { db, schema } from "@draftgg/db";
import { eq, and, inArray, sql } from "drizzle-orm";
import { registry, scorePlayerMatch, scoreLineup } from "@draftgg/core";
import type { QueuePort } from "@draftgg/core";

/**
 * scoring.compute — recompute a player's FULL gameweek score from scratch.
 * Idempotent: fetches ALL player stats across ALL matches in the matchday
 * and sums them. Running this N times produces identical state.
 */
export async function scoringComputeJob(
  matchId: string,
  matchdayId: string,
  queue: QueuePort,
): Promise<void> {
  // Get match to resolve the game plugin
  const [match] = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, matchId))
    .limit(1);
  if (!match) return;

  const [league] = await db
    .select()
    .from(schema.leagues)
    .where(eq(schema.leagues.id, match.leagueId))
    .limit(1);
  if (!league) return;

  const plugin = registry.getPlugin(league.gameId);
  const { rules, captainMultiplier, version: ruleSetVersion } = plugin.ruleSet;

  // All matches in this matchday — needed to sum stats across games in a series
  const matchdayMatches = await db
    .select({ id: schema.matches.id })
    .from(schema.matches)
    .where(eq(schema.matches.matchdayId, matchdayId));
  const allMatchIds = matchdayMatches.map((m) => m.id);

  // Stats for the match that just arrived — tells us which players to (re)score
  const triggerStats = await db
    .select({ playerId: schema.playerMatchStats.playerId })
    .from(schema.playerMatchStats)
    .where(eq(schema.playerMatchStats.matchId, matchId));

  if (triggerStats.length === 0) {
    console.warn(`⚠️ No stats for match ${matchId}, skipping scoring`);
    return;
  }

  const now = Math.floor(Date.now() / 1000);

  for (const { playerId } of triggerStats) {
    // Fetch ALL stats for this player across the entire matchday (recompute from scratch)
    const allStats = await db
      .select()
      .from(schema.playerMatchStats)
      .where(
        and(
          eq(schema.playerMatchStats.playerId, playerId),
          inArray(schema.playerMatchStats.matchId, allMatchIds),
        ),
      );

    let totalPoints = 0;
    const combinedBreakdown: Record<string, number> = {};

    for (const s of allStats) {
      const validated = plugin.validateStats(s.stats);
      const { points, breakdown } = scorePlayerMatch(validated, rules, captainMultiplier);
      totalPoints += points;
      for (const [k, v] of Object.entries(breakdown)) {
        combinedBreakdown[k] = (combinedBreakdown[k] ?? 0) + v;
      }
    }

    totalPoints = Math.round(totalPoints * 100) / 100;

    // Idempotent upsert — same inputs always produce the same row
    await db
      .insert(schema.playerGameweekScores)
      .values({
        playerId,
        matchdayId,
        points: totalPoints,
        breakdown: combinedBreakdown,
        ruleSetVersion,
        revision: 1,
        computedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.playerGameweekScores.playerId, schema.playerGameweekScores.matchdayId],
        set: {
          points: totalPoints,
          breakdown: combinedBreakdown,
          ruleSetVersion,
          revision: sql`${schema.playerGameweekScores.revision} + 1`,
          computedAt: now,
        },
      });

    await db.insert(schema.scoreAuditLogs).values({
      id: crypto.randomUUID(),
      playerId,
      matchdayId,
      oldPoints: null,
      newPoints: totalPoints,
      reason: `Recomputed from ${allStats.length} match(es) in matchday (trigger: ${matchId})`,
      ruleSetVersion,
    });
  }

  console.log(`📊 Scored ${triggerStats.length} players for matchday ${matchdayId}`);

  // If all matches in the matchday are final, score lineups
  const pendingMatches = await db
    .select({ id: schema.matches.id })
    .from(schema.matches)
    .where(
      and(
        eq(schema.matches.matchdayId, matchdayId),
        sql`${schema.matches.status} NOT IN ('final', 'cancelled', 'postponed')`,
      ),
    );

  if (pendingMatches.length === 0) {
    console.log(`🏁 All matches final for matchday ${matchdayId}, scoring lineups`);
    await queue.add("score-lineups", {
      type: "score.lineups",
      id: `score-lineups-${matchdayId}`,
      payload: { matchdayId },
    });
  }
}

/**
 * scoreLineups — recompute all lineup scores for a matchday.
 * Idempotent: always a fresh sum of PlayerGameweekScores.
 */
export async function scoreLineupsJob(matchdayId: string, queue: QueuePort): Promise<void> {
  console.log(`🏆 Scoring lineups for matchday ${matchdayId}...`);

  const lockedLineups = await db
    .select()
    .from(schema.lineups)
    .where(
      and(eq(schema.lineups.matchdayId, matchdayId), eq(schema.lineups.status, "locked")),
    );

  if (lockedLineups.length === 0) {
    console.log("📭 No locked lineups to score");
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const affectedLeagueIds = new Set<string>();

  for (const lineup of lockedLineups) {
    // Resolve the game plugin via the fantasy league
    const [fantasyLeague] = await db
      .select()
      .from(schema.fantasyLeagues)
      .where(eq(schema.fantasyLeagues.id, lineup.leagueId))
      .limit(1);
    if (!fantasyLeague) continue;

    const plugin = registry.getPlugin(fantasyLeague.gameId);

    const slots = await db
      .select()
      .from(schema.lineupSlots)
      .where(eq(schema.lineupSlots.lineupId, lineup.id));

    // Fetch each slot's gameweek score — 0 if the player had no stats
    const slotScores = await Promise.all(
      slots.map(async (slot) => {
        const [score] = await db
          .select({ points: schema.playerGameweekScores.points })
          .from(schema.playerGameweekScores)
          .where(
            and(
              eq(schema.playerGameweekScores.playerId, slot.playerId),
              eq(schema.playerGameweekScores.matchdayId, matchdayId),
            ),
          )
          .limit(1);

        return {
          slotId: slot.slotId,
          playerId: slot.playerId,
          points: score?.points ?? 0,
          isCaptain: slot.isCaptain,
        };
      }),
    );

    const totalPoints = scoreLineup(slotScores, plugin.ruleSet.captainMultiplier);

    await db
      .insert(schema.lineupGameweekScores)
      .values({ lineupId: lineup.id, matchdayId, totalPoints, computedAt: now })
      .onConflictDoUpdate({
        target: [schema.lineupGameweekScores.lineupId, schema.lineupGameweekScores.matchdayId],
        set: { totalPoints, computedAt: now },
      });

    await db
      .update(schema.lineups)
      .set({ status: "scored" })
      .where(eq(schema.lineups.id, lineup.id));

    affectedLeagueIds.add(lineup.leagueId);
  }

  // Trigger leaderboard refresh for each affected league
  for (const leagueId of affectedLeagueIds) {
    await queue.add("leaderboard-refresh", {
      type: "leaderboard.refresh",
      id: `lb-refresh-${leagueId}-${matchdayId}`,
      payload: { leagueId, matchdayId },
    });
    // Also refresh the cumulative overall board
    await queue.add("leaderboard-refresh", {
      type: "leaderboard.refresh",
      id: `lb-refresh-${leagueId}-overall`,
      payload: { leagueId, matchdayId: null },
    });
  }

  // Transition matchday to 'settling' and schedule the finalization window
  const settleWindowMs = Number(process.env.SETTLE_WINDOW_MS) || 2 * 60 * 60 * 1000; // 2h default

  await db
    .update(schema.matchdays)
    .set({ status: "settling" })
    .where(
      and(
        eq(schema.matchdays.id, matchdayId),
        sql`${schema.matchdays.status} NOT IN ('settling', 'finalized')`,
      ),
    );

  await queue.addDelayed(
    "scoring-finalize",
    {
      type: "scoring.finalize",
      id: `scoring-finalize-${matchdayId}`,
      payload: { matchdayId },
    },
    settleWindowMs,
  );

  console.log(`🏆 Scored ${lockedLineups.length} lineups · matchday ${matchdayId} → settling (finalize in ${settleWindowMs / 60_000} min)`);
}
