import { Hono } from "hono";
import { registry, AccountNotFoundError, type LiveGame } from "@draftgg/core";
import { RiotApiError, computePersonalMatchRating, type LolPersonalStats } from "@draftgg/game-lol";
import { clientIp, tryLookup, createLookupCache } from "../lib/lookup-rate-limit";
import { fetchLastMatchStats } from "../lib/live-game";

/**
 * Free-text player lookup — resolve any Riot ID (GameName#Tag + platform),
 * live from Riot, and never persist anything. Unlike every other route in
 * this app, the input here is an arbitrary string typed by a visitor rather
 * than an already-known puuid, so it gets its own rate limit + cache (see
 * lib/lookup-rate-limit.ts) instead of reusing force-update-limit.ts.
 */
export const lookupRoutes = new Hono();

const MATCHES_DEFAULT_LIMIT = 8;
const MATCHES_MAX_LIMIT = 10;
const RIOT_ID_MAX_LEN = 32;

type AccountLookupResult = {
  puuid: string;
  account: { gameName: string; tagLine: string; platform: string; region: string; profileIconId: number | null };
  standings: {
    queue: string;
    label: string;
    tier: string;
    rank: string;
    leaguePoints: number;
    wins: number;
    losses: number;
  }[];
};

type MatchHistoryMatch = {
  matchId: string;
  playedAt: number;
  durationSec: number;
  patch: string;
  queueId: number;
  championName: string;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  stats: Record<string, unknown>;
  rating: number | null;
};

// ── GET /api/lookup/:gameId/live-game — live game for a resolved puuid ──
// An arbitrary puuid (never persisted here), resolved from a prior account
// lookup. Returns `{ liveGame: null }` when the player is not in a game —
// the normal state, not a 404. Shares the account/matches routes' per-IP
// bucket + 60s cache, so a reload doesn't double-spend the lookup budget.
lookupRoutes.get("/api/lookup/:gameId/live-game", async (c) => {
  const { gameId } = c.req.param();

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const provider = plugin.personalProvider;
  if (!provider?.fetchLiveGame) {
    return c.json({ error: "Live game is not available for this game" }, 503);
  }

  const platform = c.req.query("platform") ?? "";
  if (!provider.platforms.includes(platform)) {
    return c.json({ error: `Unknown platform: ${platform}` }, 400);
  }

  const puuid = c.req.query("puuid") ?? "";
  if (!puuid) return c.json({ error: "puuid is required" }, 400);

  const cacheKey = `${gameId}:${platform}:${puuid}`;
  const cached = liveGameCache.get(cacheKey);
  if (cached !== undefined) return c.json({ liveGame: cached });

  // One search action, same budget as the account/matches lookups.
  const rate = tryLookup(clientIp(c));
  if (!rate.ok) {
    return c.json(
      { error: "Too many lookups — try again in a few minutes", retryAfterSec: rate.retryAfterSec },
      429,
    );
  }

  let liveGame: LiveGame | null;
  try {
    liveGame = await provider.fetchLiveGame({ puuid, platform });
  } catch (err) {
    if (err instanceof RiotApiError && err.status === 429) {
      return c.json({ error: "Riot API is busy, try again shortly" }, 503);
    }
    throw err;
  }

  // Same enrichment as the leaderboard live-game route: tracked participants
  // get their last ranked match as a stand-in for live KDA/CS/gold, which
  // the spectator feed does not carry.
  const lastStats = liveGame
    ? await fetchLastMatchStats(
        liveGame.participants.map((p) => p.puuid),
        new Map(liveGame.participants.map((p) => [p.puuid, p.championId])),
        Object.values(plugin.rankedQueueMatchIds ?? {}),
      )
    : {};

  liveGameCache.set(cacheKey, liveGame);
  return c.json({ liveGame, lastStats });
});

const liveGameCache = createLookupCache<LiveGame | null>();
const accountCache = createLookupCache<AccountLookupResult>();
const matchesCache = createLookupCache<MatchHistoryMatch[]>();

function trimmed(value: string | undefined, maxLen: number): string {
  return (value ?? "").trim().slice(0, maxLen);
}

// ── GET /api/lookup/:gameId/account — resolve a Riot ID + current standings ──
lookupRoutes.get("/api/lookup/:gameId/account", async (c) => {
  const { gameId } = c.req.param();

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const provider = plugin.personalProvider;
  if (!provider) {
    return c.json({ error: "Player lookup is not configured (RIOT_API_KEY missing)" }, 503);
  }

  const platform = c.req.query("platform") ?? "";
  if (!provider.platforms.includes(platform)) {
    return c.json({ error: `Unknown platform: ${platform}` }, 400);
  }

  const gameName = trimmed(c.req.query("gameName"), RIOT_ID_MAX_LEN);
  const tagLine = trimmed(c.req.query("tagLine"), RIOT_ID_MAX_LEN);
  if (!gameName || !tagLine) {
    return c.json({ error: "gameName and tagLine are required" }, 400);
  }

  // Cached before the rate limit is spent: a reload or double-effect hitting
  // the same query must not burn the visitor's lookup budget.
  const cacheKey = `${gameId}:${platform}:${gameName.toLowerCase()}#${tagLine.toLowerCase()}`;
  const cached = accountCache.get(cacheKey);
  if (cached) return c.json(cached);

  const rate = tryLookup(clientIp(c));
  if (!rate.ok) {
    return c.json(
      { error: "Too many lookups — try again in a few minutes", retryAfterSec: rate.retryAfterSec },
      429,
    );
  }

  let resolved;
  try {
    resolved = await provider.resolveAccount({ gameName, tagLine, platform });
  } catch (err) {
    if (err instanceof AccountNotFoundError) return c.json({ error: "Riot account not found" }, 404);
    if (err instanceof RiotApiError && err.status === 429) {
      return c.json({ error: "Riot API is busy, try again shortly" }, 503);
    }
    throw err;
  }

  const [standings, profileIconId] = await Promise.all([
    provider.fetchRankedStandings({ puuid: resolved.puuid, platform }),
    provider.fetchProfileIconId?.({ puuid: resolved.puuid, platform }) ?? Promise.resolve(null),
  ]);

  const byQueue = new Map(standings.map((s) => [s.queueType, s]));
  const joined = (plugin.rankedQueues ?? []).flatMap((q) => {
    const s = byQueue.get(q.id);
    if (!s) return [];
    return [{ queue: q.id, label: q.label, tier: s.tier, rank: s.rank, leaguePoints: s.leaguePoints, wins: s.wins, losses: s.losses }];
  });

  const result: AccountLookupResult = {
    puuid: resolved.puuid,
    account: {
      gameName: resolved.gameName,
      tagLine: resolved.tagLine,
      platform: resolved.platform,
      region: resolved.region,
      profileIconId,
    },
    standings: joined,
  };

  accountCache.set(cacheKey, result);
  return c.json(result);
});

// ── GET /api/lookup/:gameId/matches — recent matches for a resolved puuid ──
lookupRoutes.get("/api/lookup/:gameId/matches", async (c) => {
  const { gameId } = c.req.param();

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const provider = plugin.personalProvider;
  if (!provider) {
    return c.json({ error: "Player lookup is not configured (RIOT_API_KEY missing)" }, 503);
  }

  const platform = c.req.query("platform") ?? "";
  if (!provider.platforms.includes(platform)) {
    return c.json({ error: `Unknown platform: ${platform}` }, 400);
  }

  const puuid = c.req.query("puuid") ?? "";
  if (!puuid) return c.json({ error: "puuid is required" }, 400);

  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? MATCHES_DEFAULT_LIMIT), 1), MATCHES_MAX_LIMIT);

  const cacheKey = `${gameId}:${platform}:${puuid}:${limit}`;
  const cached = matchesCache.get(cacheKey);
  if (cached) return c.json({ matches: cached });

  // Shares the account route's per-IP bucket — one search action spends both.
  const rate = tryLookup(clientIp(c));
  if (!rate.ok) {
    return c.json(
      { error: "Too many lookups — try again in a few minutes", retryAfterSec: rate.retryAfterSec },
      429,
    );
  }

  try {
    // fetchRecentMatchIds bounds pagination to the requested count — a plain
    // fetchMatchIds (no `since`) pages through the player's whole history,
    // which for a prolific player can take minutes of rate-limited Riot
    // calls and time out the request; unacceptable for a live lookup.
    const matchIds = provider.fetchRecentMatchIds
      ? await provider.fetchRecentMatchIds({ puuid, platform, count: limit })
      : (await provider.fetchMatchIds({ puuid, platform })).slice(0, limit);

    const matches: MatchHistoryMatch[] = [];
    for (const matchId of matchIds) {
      const m = provider.fetchPersonalMatchSummary
        ? await provider.fetchPersonalMatchSummary({ puuid, platform, matchId })
        : await provider.fetchPersonalMatch({ puuid, platform, matchId });

      matches.push({
        matchId: m.matchId,
        playedAt: m.playedAt,
        durationSec: m.durationSec,
        patch: m.patch,
        queueId: m.queueId,
        championName: m.championName,
        role: m.role,
        win: m.win,
        kills: m.kills,
        deaths: m.deaths,
        assists: m.assists,
        stats: m.stats,
        rating:
          gameId === "lol"
            ? computePersonalMatchRating({
                kills: m.kills,
                deaths: m.deaths,
                assists: m.assists,
                durationSec: m.durationSec,
                role: m.role,
                win: m.win,
                stats: m.stats as unknown as LolPersonalStats,
              })
            : null,
      });
    }

    matchesCache.set(cacheKey, matches);
    return c.json({ matches });
  } catch (err) {
    if (err instanceof RiotApiError && err.status === 429) {
      return c.json({ error: "Riot API is busy, try again shortly" }, 503);
    }
    throw err;
  }
});
