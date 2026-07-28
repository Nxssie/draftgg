import { db, schema } from "@draftgg/db";
import { eq, and, ilike, sql } from "drizzle-orm";
import { registry, aggregateSeriesStats } from "@draftgg/core";
import type { QueuePort } from "@draftgg/core";
import type { LeaguepediaProvider } from "@draftgg/game-lol";
import { createHash } from "crypto";

interface PlayerStatEntry {
  participantId: string;
  handle: string;
  stats: Record<string, number>;
}

/**
 * stats-fetch — fetch and persist match stats from the provider.
 * Called ~15 min after a match ends (final) or during live polling.
 *
 * The match must already exist in the DB with its external ID recorded
 * in the external_ids table (populated by schedule-sync / roster-sync).
 *
 * Player mapping: looks up by handle (case-insensitive) against the
 * players table. Falls back to external_ids if an explicit lolesports
 * player ID mapping exists.
 */
export async function statsFetchJob(
  matchId: string,
  matchdayId: string,
  isFinal: boolean,
  queue: QueuePort,
): Promise<void> {
  const label = isFinal ? "final" : "live";
  console.log(`📡 Fetching ${label} stats for match ${matchId}...`);

  // Resolve the match and its external ID
  const [match] = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.id, matchId))
    .limit(1);
  if (!match) {
    console.warn(`⚠️ Match ${matchId} not found, skipping stats-fetch`);
    return;
  }

  if (match.status === "cancelled" || match.status === "postponed") {
    console.log(`⏭️ Match ${matchId} is ${match.status}, skipping stats-fetch`);
    return;
  }

  const [externalIdRow] = await db
    .select()
    .from(schema.externalIds)
    .where(
      and(
        eq(schema.externalIds.entityType, "match"),
        eq(schema.externalIds.internalId, matchId),
      ),
    )
    .limit(1);

  if (!externalIdRow) {
    console.warn(`⚠️ No external ID for match ${matchId} — run schedule-sync first`);
    return;
  }

  // Game IDs for BO3/BO5: individual game IDs stored in metadata by catalog-sync
  const metadata = (externalIdRow.metadata ?? {}) as Record<string, unknown>;
  const gameIds: string[] = Array.isArray(metadata.gameIds)
    ? (metadata.gameIds as string[])
    : [externalIdRow.externalId];

  // Resolve the game plugin and pick a capable provider
  const [league] = await db
    .select()
    .from(schema.leagues)
    .where(eq(schema.leagues.id, match.leagueId))
    .limit(1);
  if (!league) return;

  const plugin = registry.getPlugin(league.gameId);
  const capability = isFinal ? "finalStats" : "liveStats";
  const provider = plugin.providers.find((p) => p.capabilities.includes(capability));

  if (!provider) {
    console.warn(`⚠️ No provider with ${capability} for game ${league.gameId}`);
    return;
  }

  // Fetch raw stats — aggregate across all games for BO3/BO5 series
  let rawData: Record<string, unknown>;
  try {
    if (isFinal && provider.providerId === "leaguepedia") {
      // Leaguepedia has no shared ID space with lolesports — resolve the game
      // by team names + approximate date instead of an opaque match/game ID.
      const [team1, team2] = await Promise.all([
        db.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, match.team1Id)).limit(1),
        db.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, match.team2Id)).limit(1),
      ]);
      if (!team1[0] || !team2[0]) {
        console.warn(`⚠️ Cannot resolve team names for match ${matchId}, skipping stats-fetch`);
        return;
      }
      rawData = await (provider as LeaguepediaProvider).fetchFinalStatsByTeams(
        team1[0].name,
        team2[0].name,
        match.startedAt,
      );
    } else if (isFinal && gameIds.length > 1) {
      rawData = await fetchAggregatedStats(provider, gameIds);
    } else {
      rawData = isFinal
        ? await provider.fetchFinalStats(gameIds[0])
        : await provider.fetchLiveStats(externalIdRow.externalId);
    }
  } catch (err) {
    console.error(
      `❌ Provider ${provider.providerId} failed for match ${externalIdRow.externalId}:`,
      err,
    );
    throw err; // let BullMQ retry
  }

  // Detect changes via payload hash — avoid re-scoring unchanged data
  const payloadHash = createHash("sha256").update(JSON.stringify(rawData)).digest("hex");
  if (isFinal && match.payloadHash === payloadHash) {
    console.log(`✓ Match ${matchId} stats unchanged (hash match), skipping`);
    return;
  }

  // The lolesports provider returns { playerStats: [...] }
  const playerStats = (rawData.playerStats ?? []) as PlayerStatEntry[];

  if (playerStats.length === 0) {
    console.warn(`⚠️ No player stats in provider response for match ${externalIdRow.externalId}`);
    return;
  }

  const sourceProvider = provider.providerId as "lolesports" | "leaguepedia" | "grid" | "oracle_elixir" | "manual";
  const now = Math.floor(Date.now() / 1000);

  let persisted = 0;
  for (const entry of playerStats) {
    const playerId = await resolvePlayerId(entry.handle, league.gameId);
    if (!playerId) {
      console.warn(`⚠️ Cannot map handle "${entry.handle}" to a player — run roster-sync`);
      continue;
    }

    const validatedStats = plugin.validateStats(entry.stats);

    await db
      .insert(schema.playerMatchStats)
      .values({
        matchId,
        playerId,
        stats: validatedStats,
        revision: 1,
        sourceProvider,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.playerMatchStats.matchId, schema.playerMatchStats.playerId],
        set: {
          stats: validatedStats,
          revision: sql`${schema.playerMatchStats.revision} + 1`,
          sourceProvider,
        },
      });

    persisted++;
  }

  console.log(`📡 Persisted stats for ${persisted}/${playerStats.length} players in match ${matchId}`);

  // Update match status and payload hash
  if (isFinal) {
    await db
      .update(schema.matches)
      .set({ status: "final", payloadHash, endedAt: now })
      .where(eq(schema.matches.id, matchId));
  }

  // Enqueue scoring if any stats were saved
  if (persisted > 0) {
    await queue.add("scoring-compute", {
      type: "scoring.compute",
      id: `scoring-${matchId}`,
      payload: { matchId, matchdayId },
    });
  }
}

/**
 * Aggregate stats across all games in a BO3/BO5 series. Volume stats
 * (kills, gold, damage, etc.) are averaged across games so a longer series
 * doesn't inflate scores; win/multi-kill counters are summed (see
 * aggregateSeriesStats).
 */
async function fetchAggregatedStats(
  provider: { fetchFinalStats: (id: string) => Promise<Record<string, unknown>> },
  gameIds: string[],
): Promise<Record<string, unknown>> {
  const gamesByHandle = new Map<string, Record<string, number>[]>();

  for (const gameId of gameIds) {
    let gameData: Record<string, unknown>;
    try {
      gameData = await provider.fetchFinalStats(gameId);
    } catch {
      console.warn(`⚠️ Stats unavailable for game ${gameId}, skipping`);
      continue;
    }

    const gameStats = (gameData.playerStats ?? []) as PlayerStatEntry[];
    for (const entry of gameStats) {
      const list = gamesByHandle.get(entry.handle) ?? [];
      list.push(entry.stats);
      gamesByHandle.set(entry.handle, list);
    }
  }

  const playerStats = [...gamesByHandle.entries()].map(([handle, games]) => ({
    participantId: handle,
    handle,
    stats: aggregateSeriesStats(games),
  }));

  return { playerStats };
}

// Resolve handle → internal player ID.
// First tries exact external_ids mapping; falls back to players.handle (case-insensitive).
async function resolvePlayerId(handle: string, gameId: string): Promise<string | null> {
  if (!handle) return null;

  // Try explicit external_ids mapping first (most reliable)
  const [mapped] = await db
    .select({ internalId: schema.externalIds.internalId })
    .from(schema.externalIds)
    .where(
      and(
        eq(schema.externalIds.entityType, "player"),
        eq(schema.externalIds.externalId, handle),
        eq(schema.externalIds.source, "lolesports"),
      ),
    )
    .limit(1);

  if (mapped) return mapped.internalId;

  // Fallback: match by player handle in the players table (case-insensitive)
  const [player] = await db
    .select({ id: schema.players.id })
    .from(schema.players)
    .where(and(eq(schema.players.gameId, gameId), ilike(schema.players.handle, handle)))
    .limit(1);

  return player?.id ?? null;
}
