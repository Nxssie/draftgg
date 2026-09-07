import { db, schema } from "@draftgg/db";
import { eq, and, asc, desc, count, inArray, gte, sql } from "drizzle-orm";
import {
  computeEloSeries,
  defaultEloConfig,
  registry,
  softResetRating,
  type EloSeedMatch,
  type QueuePort,
} from "@draftgg/core";
import {
  eloRatingForStanding,
  LOL_ELO_LADDER_IDS,
  LOL_ELO_LADDERS,
  LOL_ELO_VERSION,
  lolEloSeasonForTimestamp,
  type LolEloLadder,
} from "@draftgg/game-lol";

/** league-v4 queues whose standing anchors some ladder's first season. */
const ANCHOR_QUEUES = new Set<string>(
  LOL_ELO_LADDER_IDS.flatMap((ladder) => {
    const queue: string | undefined = LOL_ELO_LADDERS[ladder].anchorQueue;
    return queue ? [queue] : [];
  }),
);

/** Every queue that feeds some personal ladder — the lobby backfill scope. */
const LADDER_QUEUE_IDS = LOL_ELO_LADDER_IDS.flatMap((ladder) => [...LOL_ELO_LADDERS[ladder].queueIds]);

/** First sync of a newly linked account backfills this many days of matches. */
const INITIAL_BACKFILL_DAYS = 30;
/** Overlap with the last sync so matches indexed late by Riot are not missed. */
const SYNC_OVERLAP_SEC = 3600;
/**
 * Max Riot summary calls per sync spent refetching old lobbies. A years-deep
 * account needs thousands; spreading them over cycles keeps jobs short and
 * the shared rate-limit budget for fresh-match ingestion.
 */
const LOBBY_BACKFILL_CALL_BUDGET = 200;

/**
 * personal.sync — dispatcher: enqueues one personal.account.sync job per
 * linked account. Runs on a repeat schedule; per-account jobs do the real work.
 */
export async function personalSyncDispatchJob(queue: QueuePort): Promise<void> {
  const accounts = await db.select().from(schema.linkedGameAccounts);

  for (const account of accounts) {
    // Dedup by puuid: link-enqueued, manual and scheduled syncs for the same
    // account collapse into one in-flight job instead of racing each other.
    await queue.add(
      "personal-account-sync",
      {
        type: "personal.account.sync",
        payload: { userId: account.userId, gameId: account.gameId, platform: account.platform },
      },
      { deduplicationId: `personal-account-sync-${account.puuid}` },
    );
  }

  console.log(`🎯 personal.sync dispatched ${accounts.length} account sync(s)`);
}

/**
 * personal.account.sync — incremental sync of one linked account: fetches
 * match ids newer than the last sync, downloads the ones we don't have,
 * upserts into personal_matches. Idempotent via the (puuid, matchId) PK.
 */
export async function personalAccountSyncJob(
  userId: string,
  gameId: string,
  platform: string,
  opts: { forceLpSnapshot?: boolean } = {},
): Promise<void> {
  const provider = registry.getPlugin(gameId).personalProvider;
  if (!provider) {
    console.warn(`⚠️ personal.account.sync skipped — no personalProvider for game ${gameId} (RIOT_API_KEY set?)`);
    return;
  }

  const [account] = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(
      and(
        eq(schema.linkedGameAccounts.userId, userId),
        eq(schema.linkedGameAccounts.gameId, gameId),
        eq(schema.linkedGameAccounts.platform, platform),
      ),
    )
    .limit(1);
  if (!account) return;

  // A non-null lastSyncAt with zero stored matches means a prior bug (or a
  // crash before the first match write) left this account permanently
  // capped to a tiny overlap window — self-heal by backfilling as if it had
  // never synced, instead of requiring a manual lastSyncAt reset.
  const [anyMatch] = await db
    .select({ matchId: schema.personalMatches.matchId })
    .from(schema.personalMatches)
    .where(eq(schema.personalMatches.puuid, account.puuid))
    .limit(1);

  const since =
    account.lastSyncAt !== null && anyMatch
      ? account.lastSyncAt - SYNC_OVERLAP_SEC
      : Math.floor(Date.now() / 1000) - INITIAL_BACKFILL_DAYS * 86400;

  const matchIds = await provider.fetchMatchIds({ puuid: account.puuid, platform, since });

  const existing =
    matchIds.length > 0
      ? await db
          .select({ matchId: schema.personalMatches.matchId })
          .from(schema.personalMatches)
          .where(
            and(
              eq(schema.personalMatches.puuid, account.puuid),
              inArray(schema.personalMatches.matchId, matchIds),
            ),
          )
      : [];
  const existingIds = new Set(existing.map((row) => row.matchId));

  let ingested = 0;
  for (const matchId of matchIds) {
    if (existingIds.has(matchId)) continue;
    const match = await provider.fetchPersonalMatch({ puuid: account.puuid, platform, matchId });
    await db
      .insert(schema.personalMatches)
      .values({
        puuid: match.puuid,
        matchId: match.matchId,
        gameId,
        playedAt: match.playedAt,
        durationSec: match.durationSec,
        patch: match.patch,
        queueId: match.queueId,
        championId: match.championId,
        championName: match.championName,
        role: match.role,
        win: match.win,
        kills: match.kills,
        deaths: match.deaths,
        assists: match.assists,
        items: match.items,
        perks: match.perks,
        itemEvents: match.itemEvents,
        participants: match.participants,
        stats: match.stats,
        remade: match.remade,
      })
      .onConflictDoNothing();
    ingested++;
  }

  // Lobbies are persisted since v3; fill older matches from the cheapest
  // source first: another tracked account that already ingested the same
  // matchId has the identical lobby (one Riot fetch serves every account).
  // Riot refetch is reserved for what remains, and only when another linked
  // account exists — with a single account no lobby can ever matter.
  try {
    const missing = await db
      .select({ matchId: schema.personalMatches.matchId })
      .from(schema.personalMatches)
      .where(
        and(
          eq(schema.personalMatches.puuid, account.puuid),
          inArray(schema.personalMatches.queueId, LADDER_QUEUE_IDS),
          eq(schema.personalMatches.remade, false),
          gte(schema.personalMatches.durationSec, 300),
          sql`jsonb_array_length(${schema.personalMatches.participants}) = 0`,
        ),
      );

    let riotCalls = 0;
    if (missing.length > 0) {
      const shared = await db
        .select({ matchId: schema.personalMatches.matchId, participants: schema.personalMatches.participants })
        .from(schema.personalMatches)
        .where(
          and(
            inArray(
              schema.personalMatches.matchId,
              missing.map((m) => m.matchId),
            ),
            sql`jsonb_array_length(${schema.personalMatches.participants}) > 0`,
          ),
        );
      const byMatch = new Map(shared.map((row) => [row.matchId, row.participants]));
      for (const { matchId } of missing) {
        const participants = byMatch.get(matchId);
        if (!participants) continue;
        await db
          .update(schema.personalMatches)
          .set({ participants })
          .where(and(eq(schema.personalMatches.puuid, account.puuid), eq(schema.personalMatches.matchId, matchId)));
      }

      const [linkedOthers] = await db
        .select({ n: count() })
        .from(schema.linkedGameAccounts)
        .where(eq(schema.linkedGameAccounts.gameId, "lol"));
      const refetchable = missing.filter((m) => !byMatch.has(m.matchId));
      if (Number(linkedOthers.n) > 1) {
        for (const { matchId } of refetchable) {
          if (riotCalls >= LOBBY_BACKFILL_CALL_BUDGET) break;
          const match = await provider.fetchPersonalMatchSummary({ puuid: account.puuid, platform, matchId });
          await db
            .update(schema.personalMatches)
            .set({ participants: match.participants })
            .where(and(eq(schema.personalMatches.puuid, account.puuid), eq(schema.personalMatches.matchId, matchId)));
          riotCalls++;
        }
      }
    }

    if (missing.length > 0 || riotCalls > 0) {
      console.log(
        `🎯 personal.lobby backfill ${account.gameName}#${account.tagLine}: ${missing.length} missing, ${riotCalls} Riot refetch(es)`,
      );
    }
  } catch (err) {
    console.warn(`⚠️ lobby backfill failed for ${account.gameName}#${account.tagLine}:`, err);
  }

  // Ranked standings refresh: a league-v4 failure must not block the match
  // sync progress (lastSyncAt advances regardless). Runs before the fold so
  // a freshly placed account's first snapshot anchors its ranked ladder.
  let firstAnchorSnapshot = false;
  try {
    firstAnchorSnapshot = await syncRankedStandings(account, { forceSnapshot: opts.forceLpSnapshot });
  } catch (err) {
    console.warn(`⚠️ ranked standings sync failed for ${account.gameName}#${account.tagLine}:`, err);
  }

  // Global fold, no Riot calls: cheap enough to trigger on every sync, which
  // is what self-heals rule edits and re-ladders accounts after backfills.
  // The dirty check only watches matches, so the anchor appearing (an account
  // placing for the first time) has to force the fold itself.
  try {
    await recomputeAllPersonalElo({ force: firstAnchorSnapshot });
  } catch (err) {
    console.warn("⚠️ personal elo recompute failed:", err);
  }

  await db
    .update(schema.linkedGameAccounts)
    .set({ lastSyncAt: Math.floor(Date.now() / 1000) })
    .where(
      and(
        eq(schema.linkedGameAccounts.userId, userId),
        eq(schema.linkedGameAccounts.gameId, gameId),
        eq(schema.linkedGameAccounts.platform, platform),
      ),
    );

  console.log(
    `🎯 personal.account.sync ${account.gameName}#${account.tagLine} (${platform}): ${ingested} new match(es) of ${matchIds.length}`,
  );
}

/**
 * Recomputes every lol account's personal ELO ladders from zero — one
 * independent series per ladder in LOL_ELO_LADDERS ("normal" over SR normals,
 * "solo" over ranked solo/duo), same math for both. Two layers, like real
 * ranked: a hidden MMR (slow, symmetric) and a visible rating that chases it.
 * Seasons are separate series — each folds from a soft reset of the previous
 * season's final MMR, so a better last season means a higher starting base,
 * and only the MMR truly carries over.
 *
 * MMRs are mutually dependent (the expected score of A's games uses B's rating
 * and vice versa, through the persisted lobbies), so the fold runs globally:
 * accounts in fixed puuid order, iterating to the fixed point. Ladders never
 * feed each other — a solo-queue lobby only sees solo-queue MMRs. Deterministic,
 * Riot-free; a steady-state ladder is skipped outright via the dirty check, and
 * otherwise rows are diffed before upsert, so converged runs write nothing.
 *
 * Returns whether any fold actually ran. Exported for
 * recompute-personal-elo-cli (Riot-free verification).
 */
export async function recomputeAllPersonalElo(opts: { force?: boolean } = {}): Promise<boolean> {
  const accounts = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(eq(schema.linkedGameAccounts.gameId, "lol"));
  if (accounts.length === 0) return false;

  let ran = false;
  for (const ladder of LOL_ELO_LADDER_IDS) {
    if (await recomputeLadder(ladder, accounts, opts)) ran = true;
  }
  return ran;
}

async function recomputeLadder(
  ladder: LolEloLadder,
  accounts: (typeof schema.linkedGameAccounts.$inferSelect)[],
  opts: { force?: boolean },
): Promise<boolean> {
  const queueIds = [...LOL_ELO_LADDERS[ladder].queueIds];
  const anchorQueue: string | undefined = LOL_ELO_LADDERS[ladder].anchorQueue;
  const anchors = anchorQueue ? await ladderAnchors(anchorQueue) : new Map<string, number>();

  // Cheap dirty check: in steady state the history table mirrors the ladder
  // (same count, same win tally) at the current version, so the full matches
  // read + fold can be skipped entirely. Covers insertions, deletions, Riot
  // win corrections, and version bumps; an unlink enqueues a forced fold.
  if (!opts.force) {
    const [matchesSig] = await db
      .select({
        n: count(),
        wins: sql<number>`coalesce(sum(case when ${schema.personalMatches.win} then 1 else 0 end), 0)::int`,
      })
      .from(schema.personalMatches)
      .where(
        and(
          inArray(schema.personalMatches.queueId, queueIds),
          eq(schema.personalMatches.remade, false),
          gte(schema.personalMatches.durationSec, 300),
        ),
      );
    const [historySig] = await db
      .select({
        n: count(),
        wins: sql<number>`coalesce(sum(case when ${schema.personalEloHistory.win} then 1 else 0 end), 0)::int`,
        stale: sql<number>`count(*) filter (where ${schema.personalEloHistory.eloVersion} <> ${LOL_ELO_VERSION})::int`,
      })
      .from(schema.personalEloHistory)
      .where(and(eq(schema.personalEloHistory.gameId, "lol"), eq(schema.personalEloHistory.ladder, ladder)));
    if (matchesSig.n === historySig.n && matchesSig.wins === historySig.wins && historySig.stale === 0) {
      return false;
    }
  }

  const allMatches = await db
    .select({
      puuid: schema.personalMatches.puuid,
      matchId: schema.personalMatches.matchId,
      playedAt: schema.personalMatches.playedAt,
      win: schema.personalMatches.win,
      participants: schema.personalMatches.participants,
    })
    .from(schema.personalMatches)
    .where(
      and(
        inArray(schema.personalMatches.queueId, queueIds),
        eq(schema.personalMatches.remade, false),
        // Remakes stored before the remade flag existed end short; a real SR
        // game never finishes under five minutes.
        gte(schema.personalMatches.durationSec, 300),
      ),
    );

  const tracked = new Set(accounts.map((a) => a.puuid));
  const byPuuidSeason = new Map<string, Map<string, EloSeedMatch[]>>();
  for (const m of allMatches) {
    if (!tracked.has(m.puuid)) continue; // orphaned rows (mid-unlink)
    let seasons = byPuuidSeason.get(m.puuid);
    if (!seasons) {
      seasons = new Map();
      byPuuidSeason.set(m.puuid, seasons);
    }
    const season = lolEloSeasonForTimestamp(m.playedAt);
    const list = seasons.get(season);
    if (list) list.push({ matchId: m.matchId, playedAt: m.playedAt, win: m.win, participants: m.participants });
    else seasons.set(season, [{ matchId: m.matchId, playedAt: m.playedAt, win: m.win, participants: m.participants }]);
  }

  // Working MMR map, seeded from each puuid's latest committed row — one row
  // per puuid via DISTINCT ON instead of reading the whole history table.
  const committed = await db
    .selectDistinctOn([schema.personalEloHistory.puuid], {
      puuid: schema.personalEloHistory.puuid,
      mmrAfter: schema.personalEloHistory.mmrAfter,
    })
    .from(schema.personalEloHistory)
    .where(eq(schema.personalEloHistory.ladder, ladder))
    .orderBy(
      schema.personalEloHistory.puuid,
      desc(schema.personalEloHistory.season),
      desc(schema.personalEloHistory.gamesPlayed),
    );
  const working = new Map<string, number>();
  for (const row of committed) working.set(row.puuid, row.mmrAfter);

  const sortedAccounts = [...accounts].sort((a, b) => (a.puuid < b.puuid ? -1 : 1));
  type LadderRows = {
    historyRows: (typeof schema.personalEloHistory.$inferInsert)[];
    seasonRows: (typeof schema.personalEloSeasons.$inferInsert)[];
  };
  const folded = new Map<string, LadderRows>();

  const foldPass = (): number => {
    const before = new Map(working);
    let maxShift = 0;
    for (const account of sortedAccounts) {
      const seasons = byPuuidSeason.get(account.puuid);
      if (!seasons) {
        folded.set(account.puuid, { historyRows: [], seasonRows: [] });
        continue;
      }

      const historyRows: LadderRows["historyRows"] = [];
      const seasonRows: LadderRows["seasonRows"] = [];
      let prevFinalMmr: number | null = null;
      for (const season of [...seasons.keys()].sort()) {
        const startRating =
          prevFinalMmr === null
            ? anchors.get(account.puuid) ?? defaultEloConfig.startRating
            : softResetRating(prevFinalMmr);
        const series = computeEloSeries(seasons.get(season)!, { ...defaultEloConfig, startRating }, {
          ownerPuuid: account.puuid,
          mmrOf: (puuid) => working.get(puuid),
        });
        prevFinalMmr = series.at(-1)!.mmrAfter;

        for (const entry of series) {
          historyRows.push({
            puuid: account.puuid,
            ladder,
            matchId: entry.matchId,
            gameId: account.gameId,
            eloVersion: LOL_ELO_VERSION,
            season,
            ratingBefore: entry.ratingBefore,
            ratingAfter: entry.ratingAfter,
            delta: entry.delta,
            kFactor: entry.kFactor,
            mmrBefore: entry.mmrBefore,
            mmrAfter: entry.mmrAfter,
            win: entry.win,
            gamesPlayed: entry.gamesPlayed,
            playedAt: entry.playedAt,
          });
        }

        seasonRows.push({
          puuid: account.puuid,
          ladder,
          season,
          gameId: account.gameId,
          eloVersion: LOL_ELO_VERSION,
          startRating,
          finalRating: series.at(-1)!.ratingAfter,
          finalMmr: prevFinalMmr,
          peak: Math.max(...series.map((e) => e.ratingAfter)),
          games: series.length,
          wins: series.filter((e) => e.win).length,
          firstGameAt: series[0].playedAt,
          lastGameAt: series.at(-1)!.playedAt,
        });
      }

      folded.set(account.puuid, { historyRows, seasonRows });
      const lastSeason = seasonRows.at(-1);
      if (lastSeason) working.set(account.puuid, lastSeason.finalMmr);
    }
    for (const [puuid, mmr] of working) {
      const prev = before.get(puuid);
      if (prev !== undefined) maxShift = Math.max(maxShift, Math.abs(mmr - prev));
    }
    return maxShift;
  };

  // Iterate to the fixed point: at steady state the committed ratings already
  // satisfy the fold, so the first pass shifts nothing and the run stays
  // write-free. Fresh lobbies converge within a few passes (K is small).
  for (let pass = 0; pass < 10; pass++) {
    if (foldPass() <= 0.01) break;
  }

  for (const account of sortedAccounts) {
    const { historyRows, seasonRows } = folded.get(account.puuid)!;
    await writeLadder(ladder, account, historyRows, seasonRows);
  }
  return true;
}

/**
 * Where each account's ranked ladder starts: the real standing in the given
 * league-v4 queue mapped onto the rating scale. A flat 1000 would make a
 * Master player spend hundreds of games "climbing" to a label they already
 * hold, and a 50% win rate would read identically at every rank. The earliest
 * LP snapshot is used (append-only, so the seed never drifts between
 * recomputes) and the live standing only when no snapshot exists yet.
 * Unranked accounts get no anchor and fall back to the default start.
 */
async function ladderAnchors(anchorQueue: string): Promise<Map<string, number>> {
  const anchors = new Map<string, number>();

  const current = await db
    .select({
      puuid: schema.rankedStandings.puuid,
      tier: schema.rankedStandings.tier,
      rank: schema.rankedStandings.rank,
      leaguePoints: schema.rankedStandings.leaguePoints,
    })
    .from(schema.rankedStandings)
    .where(and(eq(schema.rankedStandings.gameId, "lol"), eq(schema.rankedStandings.queueType, anchorQueue)));
  for (const row of current) {
    const rating = eloRatingForStanding(row);
    if (rating !== undefined) anchors.set(row.puuid, rating);
  }

  const earliest = await db
    .selectDistinctOn([schema.rankedLpHistory.puuid], {
      puuid: schema.rankedLpHistory.puuid,
      tier: schema.rankedLpHistory.tier,
      rank: schema.rankedLpHistory.rank,
      leaguePoints: schema.rankedLpHistory.leaguePoints,
    })
    .from(schema.rankedLpHistory)
    .where(and(eq(schema.rankedLpHistory.gameId, "lol"), eq(schema.rankedLpHistory.queueType, anchorQueue)))
    .orderBy(schema.rankedLpHistory.puuid, asc(schema.rankedLpHistory.snapshotAt));
  for (const row of earliest) {
    const rating = eloRatingForStanding(row);
    if (rating !== undefined) anchors.set(row.puuid, rating);
  }

  return anchors;
}

/** Diffs a folded ladder against the stored rows and persists only changes. */
async function writeLadder(
  ladder: LolEloLadder,
  account: { puuid: string; gameId: string; gameName: string; tagLine: string },
  historyRows: (typeof schema.personalEloHistory.$inferInsert)[],
  seasonRows: (typeof schema.personalEloSeasons.$inferInsert)[],
): Promise<void> {
  const existing = await db
    .select({
      matchId: schema.personalEloHistory.matchId,
      ratingAfter: schema.personalEloHistory.ratingAfter,
      mmrAfter: schema.personalEloHistory.mmrAfter,
      eloVersion: schema.personalEloHistory.eloVersion,
    })
    .from(schema.personalEloHistory)
    .where(and(eq(schema.personalEloHistory.puuid, account.puuid), eq(schema.personalEloHistory.ladder, ladder)));

  const liveIds = new Set(historyRows.map((row) => row.matchId));
  const staleIds = existing
    .filter((row) => !liveIds.has(row.matchId) || row.eloVersion !== LOL_ELO_VERSION)
    .map((row) => row.matchId);
  if (staleIds.length > 0) {
    await db
      .delete(schema.personalEloHistory)
      .where(
        and(
          eq(schema.personalEloHistory.puuid, account.puuid),
          eq(schema.personalEloHistory.ladder, ladder),
          inArray(schema.personalEloHistory.matchId, staleIds),
        ),
      );
  }

  const existingByMatch = new Map(existing.map((row) => [row.matchId, row]));
  const changed = historyRows.filter((row) => {
    const prev = existingByMatch.get(row.matchId);
    return (
      !prev ||
      prev.eloVersion !== LOL_ELO_VERSION ||
      prev.ratingAfter !== row.ratingAfter ||
      prev.mmrAfter !== row.mmrAfter
    );
  });

  // Chunked so a years-deep backfill stays under pg's parameter limit.
  const CHUNK = 500;
  for (let i = 0; i < changed.length; i += CHUNK) {
    await db
      .insert(schema.personalEloHistory)
      .values(changed.slice(i, i + CHUNK))
      .onConflictDoUpdate({
        target: [schema.personalEloHistory.puuid, schema.personalEloHistory.ladder, schema.personalEloHistory.matchId],
        set: {
          eloVersion: sql`excluded.elo_version`,
          season: sql`excluded.season`,
          ratingBefore: sql`excluded.rating_before`,
          ratingAfter: sql`excluded.rating_after`,
          delta: sql`excluded.delta`,
          kFactor: sql`excluded.k_factor`,
          mmrBefore: sql`excluded.mmr_before`,
          mmrAfter: sql`excluded.mmr_after`,
          win: sql`excluded.win`,
          gamesPlayed: sql`excluded.games_played`,
          playedAt: sql`excluded.played_at`,
        },
      });
  }

  // Season archive: drop seasons that no longer have games, upsert the rest.
  const existingSeasons = await db
    .select({ season: schema.personalEloSeasons.season })
    .from(schema.personalEloSeasons)
    .where(and(eq(schema.personalEloSeasons.puuid, account.puuid), eq(schema.personalEloSeasons.ladder, ladder)));
  const liveSeasons = new Set(seasonRows.map((row) => row.season));
  const staleSeasons = existingSeasons.map((row) => row.season).filter((s) => !liveSeasons.has(s));
  if (staleSeasons.length > 0) {
    await db
      .delete(schema.personalEloSeasons)
      .where(
        and(
          eq(schema.personalEloSeasons.puuid, account.puuid),
          eq(schema.personalEloSeasons.ladder, ladder),
          inArray(schema.personalEloSeasons.season, staleSeasons),
        ),
      );
  }
  if (seasonRows.length > 0) {
    await db
      .insert(schema.personalEloSeasons)
      .values(seasonRows)
      .onConflictDoUpdate({
        target: [schema.personalEloSeasons.puuid, schema.personalEloSeasons.ladder, schema.personalEloSeasons.season],
        set: {
          eloVersion: sql`excluded.elo_version`,
          startRating: sql`excluded.start_rating`,
          finalRating: sql`excluded.final_rating`,
          finalMmr: sql`excluded.final_mmr`,
          peak: sql`excluded.peak`,
          games: sql`excluded.games`,
          wins: sql`excluded.wins`,
          firstGameAt: sql`excluded.first_game_at`,
          lastGameAt: sql`excluded.last_game_at`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
  }

  const currentSeason = seasonRows.at(-1);
  console.log(
    `🎯 personal.elo[${ladder}] ${account.gameName}#${account.tagLine}: ${historyRows.length} ladder game(s) across ${seasonRows.length} season(s), rating ${currentSeason ? `${Math.round(currentSeason.finalRating)} (mmr ${Math.round(currentSeason.finalMmr)}, season ${currentSeason.season})` : "n/a"} (${changed.length} row(s) written)`,
  );
}

/**
 * Refresh a linked account's ranked standings (league-v4 snapshot). Rows for
 * queues the account no longer has an entry in (e.g. decayed out of a
 * ladder) are dropped. Also used by import-ranked-player.
 *
 * LP history normally samples once per UTC day per queue (see below), so the
 * Ladder Evolution chart doesn't visibly move on a same-day resync — a user
 * who hits "Sync now" expects the chart to reflect it immediately, so an
 * explicit force-sync (opts.forceSnapshot) bypasses that gate and always
 * records a fresh point.
 *
 * Returns whether this call recorded the account's first-ever LP snapshot for
 * an anchoring queue — the moment a ranked ladder gains its anchor.
 */
export async function syncRankedStandings(
  account: {
    puuid: string;
    gameId: string;
    platform: string;
  },
  opts: { forceSnapshot?: boolean } = {},
): Promise<boolean> {
  const provider = registry.getPlugin(account.gameId).personalProvider;
  if (!provider) return false;

  // Cosmetic — a summoner-v4 failure must not block the standings sync.
  try {
    const iconId = await provider.fetchProfileIconId?.({ puuid: account.puuid, platform: account.platform });
    if (iconId) {
      await db
        .update(schema.linkedGameAccounts)
        .set({ profileIconId: iconId })
        .where(
          and(
            eq(schema.linkedGameAccounts.puuid, account.puuid),
            eq(schema.linkedGameAccounts.gameId, account.gameId),
          ),
        );
    }
  } catch (err) {
    console.warn(`⚠️ profile icon refresh failed for puuid ${account.puuid}:`, err);
  }

  const standings = await provider.fetchRankedStandings({
    puuid: account.puuid,
    platform: account.platform,
  });

  const now = Math.floor(Date.now() / 1000);
  const freshQueues = standings.map((s) => s.queueType);

  // Read the previous standings to drop stale queues (the account decayed
  // out of a ladder).
  const existing = await db
    .select({ queueType: schema.rankedStandings.queueType })
    .from(schema.rankedStandings)
    .where(
      and(
        eq(schema.rankedStandings.puuid, account.puuid),
        eq(schema.rankedStandings.gameId, account.gameId),
      ),
    );

  // LP history is a plain time series over dates: one snapshot per UTC day
  // per queue, taken by the first sync of the day. Sampling on every sync
  // (every 15 min) would pile up 96 identical points a day; waiting for a
  // rank change (the previous behaviour) hid flat periods entirely. A held
  // position therefore still shows as a flat line, and the chart reads as
  // performance over dates, not just movement events.
  const anchoredQueues = new Set(
    (
      await db
        .selectDistinct({ queueType: schema.rankedLpHistory.queueType })
        .from(schema.rankedLpHistory)
        .where(and(eq(schema.rankedLpHistory.puuid, account.puuid), inArray(schema.rankedLpHistory.queueType, [...ANCHOR_QUEUES])))
    ).map((row) => row.queueType),
  );
  let firstAnchorSnapshot = false;

  const dayStart = Math.floor(Date.now() / 1000 / 86400) * 86400;
  const recordedToday = new Set(
    (
      await db
        .select({ queueType: schema.rankedLpHistory.queueType })
        .from(schema.rankedLpHistory)
        .where(
          and(
            eq(schema.rankedLpHistory.puuid, account.puuid),
            eq(schema.rankedLpHistory.gameId, account.gameId),
            gte(schema.rankedLpHistory.snapshotAt, dayStart),
          ),
        )
    ).map((row) => row.queueType),
  );

  const staleQueues = existing
    .map((row) => row.queueType)
    .filter((queueType) => !freshQueues.includes(queueType));
  if (staleQueues.length > 0) {
    await db
      .delete(schema.rankedStandings)
      .where(
        and(
          eq(schema.rankedStandings.puuid, account.puuid),
          eq(schema.rankedStandings.gameId, account.gameId),
          inArray(schema.rankedStandings.queueType, staleQueues),
        ),
      );
  }

  for (const s of standings) {
    await db
      .insert(schema.rankedStandings)
      .values({
        puuid: account.puuid,
        queueType: s.queueType,
        gameId: account.gameId,
        tier: s.tier,
        rank: s.rank,
        leaguePoints: s.leaguePoints,
        wins: s.wins,
        losses: s.losses,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.rankedStandings.puuid, schema.rankedStandings.queueType],
        set: {
          tier: s.tier,
          rank: s.rank,
          leaguePoints: s.leaguePoints,
          wins: s.wins,
          losses: s.losses,
          updatedAt: now,
        },
      });

    // LP history: first sync of the UTC day records that day's ladder
    // position, or any sync when explicitly force-synced. Wins/losses ride
    // along for the tooltip.
    if (opts.forceSnapshot || !recordedToday.has(s.queueType)) {
      await db
        .insert(schema.rankedLpHistory)
        .values({
          puuid: account.puuid,
          queueType: s.queueType,
          gameId: account.gameId,
          tier: s.tier,
          rank: s.rank,
          leaguePoints: s.leaguePoints,
          wins: s.wins,
          losses: s.losses,
          snapshotAt: now,
        })
        .onConflictDoNothing();
      if (ANCHOR_QUEUES.has(s.queueType) && !anchoredQueues.has(s.queueType)) firstAnchorSnapshot = true;
    }
  }
  return firstAnchorSnapshot;
}
