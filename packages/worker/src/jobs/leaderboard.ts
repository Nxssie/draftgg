import { db, schema } from "@draftgg/db";
import { eq, and } from "drizzle-orm";

/**
 * leaderboard.refresh — rebuild ranked standings for a league.
 * Pass matchdayId = null (or omit) for the cumulative overall board.
 * Idempotent upsert; safe to re-run after corrections.
 */
export async function refreshLeaderboardJob(
  leagueId: string,
  matchdayId: string | null,
): Promise<void> {
  const label = matchdayId ?? "overall";
  console.log(`🏅 Refreshing leaderboard: league=${leagueId} matchday=${label}`);

  const members = await db
    .select({ userId: schema.leagueMemberships.userId })
    .from(schema.leagueMemberships)
    .where(eq(schema.leagueMemberships.leagueId, leagueId));

  if (members.length === 0) return;

  const memberIds = new Set(members.map((m) => m.userId));

  // Load all lineup scores for this league (all matchdays for cumulative, one for per-gameweek)
  const scoreQuery = db
    .select({
      userId: schema.lineups.userId,
      matchdayId: schema.lineupGameweekScores.matchdayId,
      totalPoints: schema.lineupGameweekScores.totalPoints,
    })
    .from(schema.lineupGameweekScores)
    .innerJoin(schema.lineups, eq(schema.lineupGameweekScores.lineupId, schema.lineups.id))
    .where(eq(schema.lineups.leagueId, leagueId));

  const lineupScores = matchdayId
    ? await scoreQuery.where(
        and(
          eq(schema.lineups.leagueId, leagueId),
          eq(schema.lineupGameweekScores.matchdayId, matchdayId),
        ),
      )
    : await scoreQuery;

  // Aggregate points per user
  const pointsByUser = new Map<string, number>();
  for (const uid of memberIds) pointsByUser.set(uid, 0);

  for (const row of lineupScores) {
    if (!memberIds.has(row.userId)) continue;
    // For cumulative: sum all matchdays; for per-matchday: sum is just that one row
    pointsByUser.set(row.userId, (pointsByUser.get(row.userId) ?? 0) + row.totalPoints);
  }

  // Sort and rank
  const ranked = [...pointsByUser.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([userId, totalPoints], i) => ({ userId, totalPoints, rank: i + 1 }));

  // Empty string sentinel for "overall" (PK cannot be NULL in Postgres)
  const mdId = matchdayId ?? "";
  const now = Math.floor(Date.now() / 1000);

  for (const entry of ranked) {
    await db
      .insert(schema.leaderboardEntries)
      .values({
        leagueId,
        userId: entry.userId,
        matchdayId: mdId,
        totalPoints: entry.totalPoints,
        rank: entry.rank,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.leaderboardEntries.leagueId,
          schema.leaderboardEntries.userId,
          schema.leaderboardEntries.matchdayId,
        ],
        set: {
          totalPoints: entry.totalPoints,
          rank: entry.rank,
          updatedAt: now,
        },
      });
  }

  console.log(`🏅 Leaderboard refreshed: ${ranked.length} entries (league=${leagueId} matchday=${label})`);
}

/**
 * Refresh leaderboards for ALL active fantasy leagues.
 * Called by the periodic scheduler.
 */
export async function refreshAllLeaderboardsJob(): Promise<void> {
  const leagues = await db
    .select({ id: schema.fantasyLeagues.id })
    .from(schema.fantasyLeagues);

  for (const { id } of leagues) {
    await refreshLeaderboardJob(id, null);
  }
}
