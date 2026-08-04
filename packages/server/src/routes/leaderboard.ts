import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, gte } from "drizzle-orm";
import { registry } from "@draftgg/core";
import { computePersonalMatchRating, type LolPersonalStats } from "@draftgg/game-lol";
import { enqueue } from "../lib/queue";
import { forceUpdateRemainingSec, tryTriggerForceUpdate } from "../lib/force-update-limit";
import { ensureItemEventsBackfilled, fetchMatchupData } from "../lib/match-detail";

export const leaderboardRoutes = new Hono();

const MATCHES_PAGE_SIZE = 20;
const MATCHES_PAGE_MAX = 100;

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

  const rows = await db
    .select({
      puuid: schema.rankedStandings.puuid,
      tier: schema.rankedStandings.tier,
      rank: schema.rankedStandings.rank,
      leaguePoints: schema.rankedStandings.leaguePoints,
      wins: schema.rankedStandings.wins,
      losses: schema.rankedStandings.losses,
      updatedAt: schema.rankedStandings.updatedAt,
      userId: schema.linkedGameAccounts.userId,
      gameName: schema.linkedGameAccounts.gameName,
      tagLine: schema.linkedGameAccounts.tagLine,
      platform: schema.linkedGameAccounts.platform,
      username: schema.users.username,
      displayName: schema.users.displayName,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.rankedStandings)
    .innerJoin(
      schema.linkedGameAccounts,
      eq(schema.rankedStandings.puuid, schema.linkedGameAccounts.puuid),
    )
    .innerJoin(schema.users, eq(schema.linkedGameAccounts.userId, schema.users.id))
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
    user: {
      username: row.username,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
    },
    account: {
      gameName: row.gameName,
      tagLine: row.tagLine,
      platform: row.platform,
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

  const [user] = await db
    .select({
      username: schema.users.username,
      displayName: schema.users.displayName,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.users)
    .where(eq(schema.users.id, account.userId))
    .limit(1);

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
    user: user ?? null,
    account: {
      gameName: account.gameName,
      tagLine: account.tagLine,
      platform: account.platform,
      region: account.region,
      lastSyncAt: account.lastSyncAt,
    },
    standing: standing ?? null,
    history,
    rankedMatches: rankedMatchRows,
    // Seconds until the next manual sync may run (0 = ready now); the detail
    // page uses it to disable its Sync button across reloads.
    forceUpdateWaitSec: forceUpdateRemainingSec(puuid),
  });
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

// ── GET /api/leaderboard/:leagueId — leaderboard ─────────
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
