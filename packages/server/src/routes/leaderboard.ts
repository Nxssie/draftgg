import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, gte } from "drizzle-orm";
import { registry, type LiveGame, type PersonalMatchup, type RankedStanding } from "@draftgg/core";
import { RiotApiError, computePersonalMatchRating, type LolPersonalStats } from "@draftgg/game-lol";
import { enqueue } from "../lib/queue";
import { forceUpdateRemainingSec, tryTriggerForceUpdate } from "../lib/force-update-limit";
import { createTtlCache } from "../lib/lookup-rate-limit";
import { fetchLastMatchStats } from "../lib/live-game";
import { ensureItemEventsBackfilled, fetchMatchupData } from "../lib/match-detail";

export const leaderboardRoutes = new Hono();

const MATCHES_PAGE_SIZE = 20;
const MATCHES_PAGE_MAX = 100;

// A live indicator should poll frequently (the detail page refreshes every
// 30s), so the per-puuid force-update window (5 min) must not gate it. The
// 30s TTL cache plus the process-wide Riot rate limiter is the cost control;
// null (idle) is cached too, so an offline player's "is live?" costs one
// Riot call per 30s per server instance.
const liveGameCache = createTtlCache<LiveGame | null>(30_000);

type DuoStats = {
  puuid: string;
  account: { gameName: string; tagLine: string; platform: string; profileIconId: number | null };
  games: number;
  wins: number;
  losses: number;
  lastPlayedAt: number;
};

// Duo aggregates scan the player's whole synced match history (one JSONB
// participants array per row) on a public endpoint — cache for a few
// minutes so reloads and React double-effects don't re-scan.
const duosCache = createTtlCache<DuoStats[]>(5 * 60_000);

// Real result of a live game that just ended, keyed by the match-v5 id built
// from the spectator gameId. match-v5 lags a couple of minutes behind game
// end: successes cache long (the result never changes), misses cache short
// so the panel's retry picks the game up as soon as Riot publishes it.
const endedGameResultCache = createTtlCache<PersonalMatchup>(30 * 60_000);
const endedGameMissCache = createTtlCache<true>(60_000);

// Fetches one page of a player's match history (recent-first), each row
// rated the same way as /api/me/matches. Fetches limit+1 rows so the caller
// can tell whether another page exists without a count query. queueId
// narrows to one queue (e.g. 420 = ranked solo/duo); omitted means all
// queues, including normals/ARAM.
async function fetchMatchesPage(
  gameId: string,
  puuid: string,
  limit: number,
  offset: number,
  queueId?: number,
) {
  const rows = await db
    .select({
      matchId: schema.personalMatches.matchId,
      playedAt: schema.personalMatches.playedAt,
      durationSec: schema.personalMatches.durationSec,
      patch: schema.personalMatches.patch,
      queueId: schema.personalMatches.queueId,
      championName: schema.personalMatches.championName,
      role: schema.personalMatches.role,
      win: schema.personalMatches.win,
      kills: schema.personalMatches.kills,
      deaths: schema.personalMatches.deaths,
      assists: schema.personalMatches.assists,
      stats: schema.personalMatches.stats,
    })
    .from(schema.personalMatches)
    .where(
      and(
        eq(schema.personalMatches.puuid, puuid),
        queueId !== undefined ? eq(schema.personalMatches.queueId, queueId) : undefined,
      ),
    )
    .orderBy(desc(schema.personalMatches.playedAt))
    .limit(limit + 1)
    .offset(offset);

  const page = rows.slice(0, limit);
  const rated =
    gameId === "lol"
      ? page.map((m) => ({
          ...m,
          rating: computePersonalMatchRating({
            kills: m.kills,
            deaths: m.deaths,
            assists: m.assists,
            durationSec: m.durationSec,
            role: m.role,
            win: m.win,
            stats: m.stats as unknown as LolPersonalStats,
          }),
        }))
      : page.map((m) => ({ ...m, rating: null }));

  return { matches: rated, hasMore: rows.length > limit };
}

// Winrate with every other ranked-pool player: for each of the player's
// matches, a pool puuid on the same team is one shared game. Computed from
// the player's rows only (participants carries the whole lobby), so a duo
// game counts once regardless of whether the partner has synced. Remakes
// are excluded; pre-v3 rows with empty participants can't contribute.
async function computeDuoStats(gameId: string, puuid: string): Promise<DuoStats[]> {
  const poolRows = await db
    .select({
      puuid: schema.rankedStandings.puuid,
      gameName: schema.linkedGameAccounts.gameName,
      tagLine: schema.linkedGameAccounts.tagLine,
      platform: schema.linkedGameAccounts.platform,
      profileIconId: schema.linkedGameAccounts.profileIconId,
    })
    .from(schema.rankedStandings)
    .innerJoin(schema.linkedGameAccounts, eq(schema.rankedStandings.puuid, schema.linkedGameAccounts.puuid))
    .where(eq(schema.rankedStandings.gameId, gameId));

  // One account can hold standings in several queues — one identity each.
  const pool = new Map<string, DuoStats["account"]>();
  for (const row of poolRows) {
    if (row.puuid !== puuid && !pool.has(row.puuid)) {
      pool.set(row.puuid, {
        gameName: row.gameName,
        tagLine: row.tagLine,
        platform: row.platform,
        profileIconId: row.profileIconId,
      });
    }
  }
  if (pool.size === 0) return [];

  const rows = await db
    .select({
      playedAt: schema.personalMatches.playedAt,
      win: schema.personalMatches.win,
      remade: schema.personalMatches.remade,
      participants: schema.personalMatches.participants,
    })
    .from(schema.personalMatches)
    .where(eq(schema.personalMatches.puuid, puuid))
    .orderBy(desc(schema.personalMatches.playedAt));

  const agg = new Map<string, { games: number; wins: number; lastPlayedAt: number }>();
  for (const m of rows) {
    if (m.remade || m.participants.length === 0) continue;
    const ownTeamId = m.participants.find((p) => p.puuid === puuid)?.teamId;
    if (ownTeamId === undefined) continue;
    for (const p of m.participants) {
      if (p.puuid === puuid || p.teamId !== ownTeamId || !pool.has(p.puuid)) continue;
      const a = agg.get(p.puuid) ?? { games: 0, wins: 0, lastPlayedAt: 0 };
      a.games += 1;
      if (m.win) a.wins += 1;
      a.lastPlayedAt = Math.max(a.lastPlayedAt, m.playedAt);
      agg.set(p.puuid, a);
    }
  }

  return [...agg.entries()]
    .map(([duoPuuid, a]) => ({
      puuid: duoPuuid,
      account: pool.get(duoPuuid)!,
      games: a.games,
      wins: a.wins,
      losses: a.games - a.wins,
      lastPlayedAt: a.lastPlayedAt,
    }))
    .sort((x, y) => y.games - x.games || y.wins / y.games - x.wins / x.games || y.lastPlayedAt - x.lastPlayedAt);
}

// ── GET /api/leaderboards/ranked — per-queue ranked ladder ─
// Public, like the fantasy leaderboard: users who linked a game account,
// ordered by their current rank in the selected queue.
leaderboardRoutes.get("/api/leaderboards/ranked", async (c) => {
  const gameId = c.req.query("gameId") ?? "lol";

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const queues = plugin.rankedQueues ?? [];
  if (queues.length === 0) {
    return c.json({ error: `Ranked leaderboard not available for game ${gameId}` }, 404);
  }

  const queue = c.req.query("queue") ?? queues[0].id;
  if (!queues.some((q) => q.id === queue)) {
    return c.json({ error: `Unknown queue: ${queue}` }, 400);
  }

  // No users join: public ranked pages show the summoner identity only —
  // never the linked Discord account (avatar/display name).
  const rows = await db
    .select({
      puuid: schema.rankedStandings.puuid,
      tier: schema.rankedStandings.tier,
      rank: schema.rankedStandings.rank,
      leaguePoints: schema.rankedStandings.leaguePoints,
      wins: schema.rankedStandings.wins,
      losses: schema.rankedStandings.losses,
      updatedAt: schema.rankedStandings.updatedAt,
      gameName: schema.linkedGameAccounts.gameName,
      tagLine: schema.linkedGameAccounts.tagLine,
      platform: schema.linkedGameAccounts.platform,
      profileIconId: schema.linkedGameAccounts.profileIconId,
    })
    .from(schema.rankedStandings)
    .innerJoin(
      schema.linkedGameAccounts,
      eq(schema.rankedStandings.puuid, schema.linkedGameAccounts.puuid),
    )
    .where(
      and(
        eq(schema.rankedStandings.gameId, gameId),
        eq(schema.rankedStandings.queueType, queue),
      ),
    );

  // Rank ordering is game-specific; sort in JS — ladders are one row per
  // linked account, small enough that SQL ordering buys nothing.
  const scoreFn = plugin.rankedSortScore ?? (() => 0);
  rows.sort(
    (a, b) =>
      scoreFn(b) - scoreFn(a) || b.wins - a.wins || a.updatedAt - b.updatedAt,
  );

  const entries = rows.map((row, i) => ({
    rank: i + 1,
    puuid: row.puuid,
    account: {
      gameName: row.gameName,
      tagLine: row.tagLine,
      platform: row.platform,
      profileIconId: row.profileIconId,
    },
    tier: row.tier,
    division: row.rank,
    leaguePoints: row.leaguePoints,
    wins: row.wins,
    losses: row.losses,
    updatedAt: row.updatedAt,
  }));

  return c.json({ gameId, queue, queues, entries });
});

// ── GET /api/leaderboards/ranked/players/:puuid — player detail ─
// Current standing + LP history + recent matches for one linked account.
// Public, like the ranked ladder; no auth state involved.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid", async (c) => {
  const gameId = c.req.query("gameId") ?? "lol";

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const queues = plugin.rankedQueues ?? [];
  if (queues.length === 0) {
    return c.json({ error: `Ranked leaderboard not available for game ${gameId}` }, 404);
  }

  const queue = c.req.query("queue") ?? queues[0].id;
  if (!queues.some((q) => q.id === queue)) {
    return c.json({ error: `Unknown queue: ${queue}` }, 400);
  }

  // days is validated against the fixed chart windows (7/30/60/90), never an
  // arbitrary range.
  const days = Number(c.req.query("days") ?? "30");
  if (![7, 30, 60, 90].includes(days)) {
    return c.json({ error: "Invalid days — must be one of 7, 30, 60, 90" }, 400);
  }

  const { puuid } = c.req.param();

  const [account] = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(
      and(
        eq(schema.linkedGameAccounts.puuid, puuid),
        eq(schema.linkedGameAccounts.gameId, gameId),
      ),
    )
    .limit(1);
  if (!account) return c.json({ error: "Player not found" }, 404);

  const [standing] = await db
    .select({
      tier: schema.rankedStandings.tier,
      rank: schema.rankedStandings.rank,
      leaguePoints: schema.rankedStandings.leaguePoints,
      wins: schema.rankedStandings.wins,
      losses: schema.rankedStandings.losses,
      updatedAt: schema.rankedStandings.updatedAt,
    })
    .from(schema.rankedStandings)
    .where(
      and(
        eq(schema.rankedStandings.puuid, puuid),
        eq(schema.rankedStandings.gameId, gameId),
        eq(schema.rankedStandings.queueType, queue),
      ),
    )
    .limit(1);

  const since = Math.floor(Date.now() / 1000) - days * 86400;
  const history = await db
    .select({
      snapshotAt: schema.rankedLpHistory.snapshotAt,
      tier: schema.rankedLpHistory.tier,
      rank: schema.rankedLpHistory.rank,
      leaguePoints: schema.rankedLpHistory.leaguePoints,
      wins: schema.rankedLpHistory.wins,
      losses: schema.rankedLpHistory.losses,
    })
    .from(schema.rankedLpHistory)
    .where(
      and(
        eq(schema.rankedLpHistory.puuid, puuid),
        eq(schema.rankedLpHistory.queueType, queue),
        eq(schema.rankedLpHistory.gameId, gameId),
        gte(schema.rankedLpHistory.snapshotAt, since),
      ),
    )
    .orderBy(schema.rankedLpHistory.snapshotAt)
    .limit(1000);

  // Ranked-only, chronological W/L for the win-rate evolution chart — a
  // separate query from `matches` (which stays recent-first, all queues, for
  // the Match History list) since the chart needs a wider, queue-scoped window.
  const rankedQueueId = plugin.rankedQueueMatchIds?.[queue];
  const rankedMatchRows =
    rankedQueueId === undefined
      ? []
      : await db
          .select({
            playedAt: schema.personalMatches.playedAt,
            win: schema.personalMatches.win,
          })
          .from(schema.personalMatches)
          .where(
            and(
              eq(schema.personalMatches.puuid, puuid),
              eq(schema.personalMatches.queueId, rankedQueueId),
              gte(schema.personalMatches.playedAt, since),
            ),
          )
          .orderBy(schema.personalMatches.playedAt)
          .limit(500);

  return c.json({
    gameId,
    queue,
    queues,
    account: {
      gameName: account.gameName,
      tagLine: account.tagLine,
      platform: account.platform,
      region: account.region,
      lastSyncAt: account.lastSyncAt,
      profileIconId: account.profileIconId,
    },
    standing: standing ?? null,
    history,
    rankedMatches: rankedMatchRows,
    // Seconds until the next manual sync may run (0 = ready now); the detail
    // page uses it to disable its Sync button across reloads.
    forceUpdateWaitSec: forceUpdateRemainingSec(puuid),
  });
});

// ── GET /api/leaderboards/ranked/players/:puuid/duos — winrate per ranked-pool partner ──
// Shared games (same team, any queue, remakes excluded) with every other
// tracked player, from the player's own synced matches. Public, like the
// rest of this player's data.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/duos", async (c) => {
  const gameId = c.req.query("gameId") ?? "lol";

  try {
    registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const { puuid } = c.req.param();
  const [account] = await db
    .select({ puuid: schema.linkedGameAccounts.puuid })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.puuid, puuid), eq(schema.linkedGameAccounts.gameId, gameId)))
    .limit(1);
  if (!account) return c.json({ error: "Player not found" }, 404);

  const cacheKey = `${gameId}:${puuid}`;
  const cached = duosCache.get(cacheKey);
  if (cached) return c.json({ duos: cached });

  const duos = await computeDuoStats(gameId, puuid);
  duosCache.set(cacheKey, duos);
  return c.json({ duos });
});

// ── GET /api/leaderboards/ranked/players/:puuid/matches — match history page ─
// "Load more" beyond the first page returned by the detail route above.
// Public, like the detail route.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/matches", async (c) => {
  const { puuid } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? MATCHES_PAGE_SIZE), 1), MATCHES_PAGE_MAX);
  const offset = Math.max(Number(c.req.query("offset") ?? 0), 0);
  const queueIdParam = Number(c.req.query("queueId"));
  const queueId = Number.isInteger(queueIdParam) && queueIdParam > 0 ? queueIdParam : undefined;

  const { matches, hasMore } = await fetchMatchesPage(gameId, puuid, limit, offset, queueId);
  return c.json({ matches, hasMore });
});

// ── GET /api/leaderboards/ranked/players/:puuid/matches/:matchId — build ──
// Items/runes/purchase timeline for one match. Public, like the rest of this
// player's data; backfills item events live on first request (see lib).
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/matches/:matchId", async (c) => {
  const { puuid, matchId } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";

  const [match] = await db
    .select({
      items: schema.personalMatches.items,
      perks: schema.personalMatches.perks,
      itemEvents: schema.personalMatches.itemEvents,
    })
    .from(schema.personalMatches)
    .where(and(eq(schema.personalMatches.puuid, puuid), eq(schema.personalMatches.matchId, matchId)))
    .limit(1);
  if (!match) return c.json({ error: "Match not found" }, 404);

  const [account] = await db
    .select({ platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.puuid, puuid), eq(schema.linkedGameAccounts.gameId, gameId)))
    .limit(1);

  const build = account
    ? await ensureItemEventsBackfilled(gameId, puuid, account.platform, matchId, match)
    : match;

  return c.json({ match: build });
});

// ── GET /api/leaderboards/ranked/players/:puuid/matches/:matchId/matchup ──
// The whole match (all 10 participants), fetched live from Riot on demand.
// Public, like the rest of this player's data.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/matches/:matchId/matchup", async (c) => {
  const { puuid, matchId } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";

  const [owned] = await db
    .select({ puuid: schema.personalMatches.puuid })
    .from(schema.personalMatches)
    .where(and(eq(schema.personalMatches.puuid, puuid), eq(schema.personalMatches.matchId, matchId)))
    .limit(1);
  if (!owned) return c.json({ error: "Match not found" }, 404);

  const [account] = await db
    .select({ platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.puuid, puuid), eq(schema.linkedGameAccounts.gameId, gameId)))
    .limit(1);
  if (!account) return c.json({ error: "Matchup not available" }, 503);

  const matchup = await fetchMatchupData(gameId, account.platform, matchId);
  if (!matchup) return c.json({ error: "Matchup not available" }, 503);

  return c.json({ matchup });
});

// ── POST /api/leaderboards/ranked/players/:puuid/update — force sync ──
// Re-runs the account's incremental sync (new matches + standings refresh)
// on demand from the public detail page. Rate-limited to once per 5 min per
// player so anonymous visitors can't grind the Riot API; the dedup id
// collapses this into an in-flight scheduled sync of the same account.
leaderboardRoutes.post("/api/leaderboards/ranked/players/:puuid/update", async (c) => {
  const gameId = c.req.query("gameId") ?? "lol";

  const { puuid } = c.req.param();
  const [account] = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(
      and(
        eq(schema.linkedGameAccounts.puuid, puuid),
        eq(schema.linkedGameAccounts.gameId, gameId),
      ),
    )
    .limit(1);
  if (!account) return c.json({ error: "Player not found" }, 404);

  const limit = tryTriggerForceUpdate(puuid);
  if (!limit.ok) {
    return c.json(
      { error: "Rate limited — try again in a few minutes", retryAfterSec: limit.remainingSec },
      429,
    );
  }

  await enqueue(
    "personal-account-sync",
    "personal.account.sync",
    // force: true so the Ladder Evolution chart moves right away instead of
    // waiting for tomorrow's daily LP snapshot.
    { userId: account.userId, gameId: account.gameId, platform: account.platform, force: true },
    `personal-account-sync-${account.puuid}`,
  );

  return c.json({ ok: true });
});

// ── GET /api/leaderboards/ranked/players/:puuid/live-game ──
// The live game this tracked player is currently in, or `{ liveGame: null }`
// when idle. Public, like the rest of this player's data. Participant ranks
// are NOT included here — the panel fetches them from /live-ranks (league-v4,
// cached 15 min) so the 30s live poll stays one cheap spectator call. What is
// included is `lastStats`: each tracked participant's last ranked match as a
// stand-in for the KDA/CS/gold Riot's public API does not expose live.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/live-game", async (c) => {
  const { puuid } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const [account] = await db
    .select({ platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.puuid, puuid), eq(schema.linkedGameAccounts.gameId, gameId)))
    .limit(1);
  if (!account) return c.json({ error: "Player not found" }, 404);

  const provider = plugin.personalProvider;
  if (!provider?.fetchLiveGame) {
    return c.json({ error: "Live game is not available for this game" }, 503);
  }

  const cacheKey = `${gameId}:${puuid}`;
  let liveGame = liveGameCache.get(cacheKey);
  if (liveGame === undefined) {
    liveGame = await provider.fetchLiveGame({ puuid, platform: account.platform });
    liveGameCache.set(cacheKey, liveGame);
  }

  const lastStats = liveGame
    ? await fetchLastMatchStats(
        liveGame.participants.map((p) => p.puuid),
        new Map(liveGame.participants.map((p) => [p.puuid, p.championId])),
        Object.values(plugin.rankedQueueMatchIds ?? {}),
      )
    : {};

  // Map the game's queue id to a label when it's one of the ranked queues;
  // otherwise the panel shows the raw gameQueueConfigId (custom games etc.).
  const queueIdToType = Object.fromEntries(
    Object.entries(plugin.rankedQueueMatchIds ?? {}).map(([type, id]) => [String(id), type]),
  );
  const queueType = liveGame ? queueIdToType[String(liveGame.gameQueueConfigId)] : undefined;
  const queueLabel =
    queueType !== undefined ? (plugin.rankedQueues ?? []).find((q) => q.id === queueType)?.label : undefined;

  return c.json({
    liveGame,
    lastStats,
    queue: queueType ?? null,
    queueLabel: queueLabel ?? null,
  });
});

// ── GET /api/leaderboards/ranked/players/:puuid/live-game/result ──
// Real result of the game the live panel just watched end, addressed by the
// spectator gameId the client kept from the last live poll. match-v5 needs
// the platform-scoped id ("EUW1_<gameId>") and only publishes a finished
// game a couple of minutes later — until then the route answers
// `{ match: null }` (200) so the panel retries instead of surfacing an error.
// Public, like the rest of this player's data.
leaderboardRoutes.get("/api/leaderboards/ranked/players/:puuid/live-game/result", async (c) => {
  const { puuid } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";
  const spectatorGameId = Number(c.req.query("spectatorGameId"));
  if (!Number.isFinite(spectatorGameId) || spectatorGameId <= 0) {
    return c.json({ error: "spectatorGameId is required" }, 400);
  }

  const [account] = await db
    .select({ platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.puuid, puuid), eq(schema.linkedGameAccounts.gameId, gameId)))
    .limit(1);
  if (!account) return c.json({ error: "Player not found" }, 404);

  const matchId = `${account.platform.toUpperCase()}_${spectatorGameId}`;
  const cached = endedGameResultCache.get(matchId);
  if (cached) return c.json({ match: cached });
  if (endedGameMissCache.get(matchId)) return c.json({ match: null });

  try {
    const matchup = await fetchMatchupData(gameId, account.platform, matchId);
    if (!matchup) return c.json({ match: null });
    endedGameResultCache.set(matchId, matchup);
    return c.json({ match: matchup });
  } catch (err) {
    // match-v5 404s until a finished game is published — the normal
    // processing window after game end, not an error worth logging.
    if (err instanceof RiotApiError && (err.status === 404 || err.status === 503)) {
      endedGameMissCache.set(matchId, true);
      return c.json({ match: null });
    }
    throw err;
  }
});

// ── GET /api/leaderboards/ranked/live-ranks — ranks for live participants ──
// Batch league-v4 standings for up to 10 puuids (one live game), cached 15
// min per puuid. The live-game routes intentionally do NOT fetch these inline
// (10 serialized calls would stall the 30s live poll and the "Live now"
// widget); the panel loads them once per game instead. 404 = unranked player
// or a bot — mapped to an empty list, never an error.
const liveRanksCache = createTtlCache<RankedStanding[]>(15 * 60_000);

leaderboardRoutes.get("/api/leaderboards/ranked/live-ranks", async (c) => {
  const gameId = c.req.query("gameId") ?? "lol";
  const platform = c.req.query("platform") ?? "";
  const puuids = [
    ...new Set(
      (c.req.query("puuids") ?? "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  ].slice(0, 10);
  if (puuids.length === 0) return c.json({ error: "puuids are required" }, 400);

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const provider = plugin.personalProvider;
  if (!provider?.fetchRankedStandings) {
    return c.json({ error: "Ranks are not available for this game" }, 503);
  }
  if (!provider.platforms.includes(platform)) {
    return c.json({ error: `Unknown platform: ${platform}` }, 400);
  }

  const ranks: Record<string, RankedStanding[]> = {};
  const missing: string[] = [];
  for (const puuid of puuids) {
    const cached = liveRanksCache.get(`${platform}:${puuid}`);
    if (cached !== undefined) ranks[puuid] = cached;
    else missing.push(puuid);
  }

  for (const puuid of missing) {
    try {
      const standings = await provider.fetchRankedStandings({ puuid, platform });
      liveRanksCache.set(`${platform}:${puuid}`, standings);
      ranks[puuid] = standings;
    } catch (err) {
      if (err instanceof RiotApiError && err.status === 404) {
        liveRanksCache.set(`${platform}:${puuid}`, []);
        ranks[puuid] = [];
      } else {
        throw err;
      }
    }
  }

  return c.json({ ranks });
});

// ── GET /api/leaderboard/:leagueId ── leaderboard ─────────
leaderboardRoutes.get("/api/leaderboard/:leagueId", async (c) => {
  const { leagueId } = c.req.param();
  const matchdayId = c.req.query("matchdayId");

  // default = overall cumulative (sentinel ""); pass ?matchdayId= for a specific gameweek
  const conditions = [
    eq(schema.leaderboardEntries.leagueId, leagueId),
    eq(schema.leaderboardEntries.matchdayId, matchdayId ?? ""),
  ];

  const entries = await db
    .select({
      userId: schema.leaderboardEntries.userId,
      totalPoints: schema.leaderboardEntries.totalPoints,
      rank: schema.leaderboardEntries.rank,
      matchdayId: schema.leaderboardEntries.matchdayId,
      username: schema.users.username,
      displayName: schema.users.displayName,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.leaderboardEntries)
    .innerJoin(schema.users, eq(schema.leaderboardEntries.userId, schema.users.id))
    .where(and(...conditions))
    .orderBy(schema.leaderboardEntries.rank);

  return c.json({ leagueId, matchdayId: matchdayId ?? null, entries });
});
