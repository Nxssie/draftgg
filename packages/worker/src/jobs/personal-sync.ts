import { db, schema } from "@draftgg/db";
import { eq, and, inArray, gte, sql } from "drizzle-orm";
import { computeEloSeries, registry, type QueuePort } from "@draftgg/core";
import { LOL_ELO_VERSION, LOL_NORMAL_ELO_QUEUE_IDS } from "@draftgg/game-lol";

/** First sync of a newly linked account backfills this many days of matches. */
const INITIAL_BACKFILL_DAYS = 30;
/** Overlap with the last sync so matches indexed late by Riot are not missed. */
const SYNC_OVERLAP_SEC = 3600;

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
        stats: match.stats,
        remade: match.remade,
      })
      .onConflictDoNothing();
    ingested++;
  }

  // Pure DB fold, no Riot calls: cheap enough to run on every sync, which is
  // what self-heals rule edits and re-ladders accounts after backfills.
  try {
    await recomputePersonalElo(account);
  } catch (err) {
    console.warn(`⚠️ personal elo recompute failed for ${account.gameName}#${account.tagLine}:`, err);
  }

  // Ranked standings refresh: a league-v4 failure must not block the match
  // sync progress (lastSyncAt advances regardless).
  try {
    await syncRankedStandings(account, { forceSnapshot: opts.forceLpSnapshot });
  } catch (err) {
    console.warn(`⚠️ ranked standings sync failed for ${account.gameName}#${account.tagLine}:`, err);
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
 * Recomputes one account's personal ELO ladder (SR normal games) from zero.
 * A pure fold over stored matches — deterministic regardless of ingestion
 * order — so the result is the same whether a match arrives live or in a
 * backfill. Steady-state syncs write nothing: rows are diffed against the
 * stored history and only missing/changed rows are upserted.
 *
 * Exported for recompute-personal-elo-cli (Riot-free verification).
 */
export async function recomputePersonalElo(account: {
  puuid: string;
  gameId: string;
  gameName: string;
  tagLine: string;
}): Promise<void> {
  // One ladder per game plugin that defines one; only LoL does today.
  if (account.gameId !== "lol") return;

  const ladderMatches = await db
    .select({
      matchId: schema.personalMatches.matchId,
      playedAt: schema.personalMatches.playedAt,
      win: schema.personalMatches.win,
    })
    .from(schema.personalMatches)
    .where(
      and(
        eq(schema.personalMatches.puuid, account.puuid),
        inArray(schema.personalMatches.queueId, [...LOL_NORMAL_ELO_QUEUE_IDS]),
        eq(schema.personalMatches.remade, false),
        // Remakes stored before the remade flag existed end short; a real SR
        // game never finishes under five minutes.
        gte(schema.personalMatches.durationSec, 300),
      ),
    );

  const series = computeEloSeries(ladderMatches);
  const seriesIds = new Set(series.map((entry) => entry.matchId));

  const existing = await db
    .select({
      matchId: schema.personalEloHistory.matchId,
      ratingAfter: schema.personalEloHistory.ratingAfter,
      eloVersion: schema.personalEloHistory.eloVersion,
    })
    .from(schema.personalEloHistory)
    .where(eq(schema.personalEloHistory.puuid, account.puuid));

  const staleIds = existing
    .filter((row) => !seriesIds.has(row.matchId) || row.eloVersion !== LOL_ELO_VERSION)
    .map((row) => row.matchId);
  if (staleIds.length > 0) {
    await db
      .delete(schema.personalEloHistory)
      .where(and(eq(schema.personalEloHistory.puuid, account.puuid), inArray(schema.personalEloHistory.matchId, staleIds)));
  }

  const existingByMatch = new Map(existing.map((row) => [row.matchId, row]));
  const changed = series.filter((entry) => {
    const prev = existingByMatch.get(entry.matchId);
    return !prev || prev.eloVersion !== LOL_ELO_VERSION || prev.ratingAfter !== entry.ratingAfter;
  });

  // Chunked so a years-deep backfill stays under pg's parameter limit.
  const CHUNK = 500;
  for (let i = 0; i < changed.length; i += CHUNK) {
    await db
      .insert(schema.personalEloHistory)
      .values(
        changed.slice(i, i + CHUNK).map((entry) => ({
          puuid: account.puuid,
          matchId: entry.matchId,
          gameId: account.gameId,
          eloVersion: LOL_ELO_VERSION,
          ratingBefore: entry.ratingBefore,
          ratingAfter: entry.ratingAfter,
          delta: entry.delta,
          kFactor: entry.kFactor,
          win: entry.win,
          gamesPlayed: entry.gamesPlayed,
          playedAt: entry.playedAt,
        })),
      )
      .onConflictDoUpdate({
        target: [schema.personalEloHistory.puuid, schema.personalEloHistory.matchId],
        set: {
          eloVersion: sql`excluded.elo_version`,
          ratingBefore: sql`excluded.rating_before`,
          ratingAfter: sql`excluded.rating_after`,
          delta: sql`excluded.delta`,
          kFactor: sql`excluded.k_factor`,
          win: sql`excluded.win`,
          gamesPlayed: sql`excluded.games_played`,
          playedAt: sql`excluded.played_at`,
        },
      });
  }

  const current = series.at(-1);
  console.log(
    `🎯 personal.elo ${account.gameName}#${account.tagLine}: ${series.length} ladder game(s), rating ${current ? current.ratingAfter : "n/a"} (${changed.length} row(s) written)`,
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
 */
export async function syncRankedStandings(
  account: {
    puuid: string;
    gameId: string;
    platform: string;
  },
  opts: { forceSnapshot?: boolean } = {},
): Promise<void> {
  const provider = registry.getPlugin(account.gameId).personalProvider;
  if (!provider) return;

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
    }
  }
}
