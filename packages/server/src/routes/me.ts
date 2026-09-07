import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, inArray, count, sql } from "drizzle-orm";
import { AccountNotFoundError, registry } from "@draftgg/core";
import {
  computePersonalMatchRating,
  eloTierForRating,
  LOL_ELO_LADDER_IDS,
  LOL_ELO_LADDERS,
  type LolEloLadder,
  type LolPersonalStats,
} from "@draftgg/game-lol";
import { getUser } from "./auth";
import { enqueue } from "../lib/queue";
import { ensureItemEventsBackfilled, fetchMatchupData } from "../lib/match-detail";

export const meRoutes = new Hono();

// ── GET /api/me/game-accounts — linked game accounts ─────
meRoutes.get("/api/me/game-accounts", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const accounts = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(eq(schema.linkedGameAccounts.userId, user.id));

  return c.json({ accounts });
});

// ── POST /api/me/game-accounts — link a Riot ID ──────────
meRoutes.post("/api/me/game-accounts", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const body = await c.req.json().catch(() => null);
  const gameName = typeof body?.gameName === "string" ? body.gameName.trim() : "";
  const tagLine = typeof body?.tagLine === "string" ? body.tagLine.trim() : "";
  const platform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "";
  const gameId = typeof body?.gameId === "string" ? body.gameId : "lol";

  if (!gameName || !tagLine || !platform) {
    return c.json({ error: "gameName, tagLine and platform are required" }, 400);
  }

  const provider = registry.getPlugin(gameId).personalProvider;
  if (!provider) {
    return c.json({ error: "Personal match tracking is not configured (RIOT_API_KEY missing)" }, 503);
  }
  if (!provider.platforms.includes(platform)) {
    return c.json({ error: `Unknown platform: ${platform}` }, 400);
  }

  let resolved;
  try {
    resolved = await provider.resolveAccount({ gameName, tagLine, platform });
  } catch (err) {
    if (err instanceof AccountNotFoundError) {
      return c.json({ error: "Riot account not found" }, 404);
    }
    throw err;
  }

  const [account] = await db
    .insert(schema.linkedGameAccounts)
    .values({
      userId: user.id,
      gameId,
      platform,
      region: resolved.region,
      gameName: resolved.gameName,
      tagLine: resolved.tagLine,
      puuid: resolved.puuid,
      // Reset on relink so a changed account gets its initial backfill.
      lastSyncAt: null,
    })
    .onConflictDoUpdate({
      target: [
        schema.linkedGameAccounts.userId,
        schema.linkedGameAccounts.gameId,
        schema.linkedGameAccounts.platform,
      ],
      set: {
        region: resolved.region,
        gameName: resolved.gameName,
        tagLine: resolved.tagLine,
        puuid: resolved.puuid,
        lastSyncAt: null,
      },
    })
    .returning();

  await enqueue(
    "personal-account-sync",
    "personal.account.sync",
    { userId: user.id, gameId, platform },
    `personal-account-sync-${resolved.puuid}`,
  );

  return c.json({ account }, 201);
});

// ── POST /api/me/game-accounts/:platform/sync — manual refresh ──
meRoutes.post("/api/me/game-accounts/:platform/sync", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const { platform } = c.req.param();
  const gameId = c.req.query("gameId") ?? "lol";

  const [account] = await db
    .select({ puuid: schema.linkedGameAccounts.puuid })
    .from(schema.linkedGameAccounts)
    .where(
      and(
        eq(schema.linkedGameAccounts.userId, user.id),
        eq(schema.linkedGameAccounts.gameId, gameId),
        eq(schema.linkedGameAccounts.platform, platform),
      ),
    )
    .limit(1);
  if (!account) return c.json({ error: "Account not linked" }, 404);

  await enqueue(
    "personal-account-sync",
    "personal.account.sync",
    // force: true — a manual "Sync now" should move the Ladder Evolution
    // chart right away, not wait for tomorrow's daily LP snapshot.
    { userId: user.id, gameId, platform, force: true },
    `personal-account-sync-${account.puuid}`,
  );

  return c.json({ ok: true });
});

// ── GET /api/me/elo — personal ELO ladders (SR normals, ranked solo/duo) ──
meRoutes.get("/api/me/elo", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const gameId = c.req.query("gameId") ?? "lol";
  const limitParam = Number(c.req.query("historyLimit"));
  const historyLimit = Math.min(Math.max(Number.isInteger(limitParam) && limitParam > 0 ? limitParam : 200, 1), 1000);

  const accounts = await db
    .select()
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)));

  const ladders: {
    puuid: string;
    gameName: string;
    tagLine: string;
    platform: string;
    ladder: LolEloLadder;
    ladderLabel: string;
    season: string;
    rating: number;
    mmr: number;
    tier: string;
    peak: number;
    streak: { type: "W" | "L"; count: number };
    games: number;
    wins: number;
    losses: number;
    history: { matchId: string; playedAt: number; season: string; ratingAfter: number; delta: number; mmrAfter: number; win: boolean }[];
    seasons: {
      season: string;
      startRating: number;
      finalRating: number;
      finalMmr: number;
      peak: number;
      games: number;
      wins: number;
      losses: number;
    }[];
  }[] = [];
  // Ladder order is the display order: normals first, then solo queue.
  for (const account of accounts) for (const ladder of LOL_ELO_LADDER_IDS) {
    const ownLadder = and(eq(schema.personalEloHistory.puuid, account.puuid), eq(schema.personalEloHistory.ladder, ladder));

    // Season DESC, then gamesPlayed DESC (per-season counter): the latest row
    // needs no playedAt/matchId tiebreaker and is independent of collation.
    const [latest] = await db
      .select()
      .from(schema.personalEloHistory)
      .where(ownLadder)
      .orderBy(desc(schema.personalEloHistory.season), desc(schema.personalEloHistory.gamesPlayed))
      .limit(1);
    if (!latest) continue;

    const [totals] = await db
      .select({
        games: count(),
        wins: sql<number>`sum(case when ${schema.personalEloHistory.win} then 1 else 0 end)`,
      })
      .from(schema.personalEloHistory)
      .where(ownLadder);

    const [seasonPeak] = await db
      .select({ peak: sql<number>`max(${schema.personalEloHistory.ratingAfter})` })
      .from(schema.personalEloHistory)
      .where(and(ownLadder, eq(schema.personalEloHistory.season, latest.season)));

    const seasonArchive = await db
      .select()
      .from(schema.personalEloSeasons)
      .where(and(eq(schema.personalEloSeasons.puuid, account.puuid), eq(schema.personalEloSeasons.ladder, ladder)))
      .orderBy(desc(schema.personalEloSeasons.season));

    const history = await db
      .select({
        matchId: schema.personalEloHistory.matchId,
        playedAt: schema.personalEloHistory.playedAt,
        season: schema.personalEloHistory.season,
        ratingAfter: schema.personalEloHistory.ratingAfter,
        delta: schema.personalEloHistory.delta,
        mmrAfter: schema.personalEloHistory.mmrAfter,
        win: schema.personalEloHistory.win,
      })
      .from(schema.personalEloHistory)
      .where(ownLadder)
      .orderBy(desc(schema.personalEloHistory.season), desc(schema.personalEloHistory.gamesPlayed))
      .limit(historyLimit);

    // Current W/L streak: trailing same-result games within the latest season.
    // Runs on the chronological list (after the reverse below), so the walk
    // starts at the newest game.
    history.reverse();
    let streakType: "W" | "L" | null = null;
    let streakCount = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (h.season !== latest.season) break;
      const type = h.win ? "W" : "L";
      if (streakType === null) streakType = type;
      if (type !== streakType) break;
      streakCount++;
    }

    const games = Number(totals.games);
    const wins = Number(totals.wins);
    ladders.push({
      puuid: account.puuid,
      gameName: account.gameName,
      tagLine: account.tagLine,
      platform: account.platform,
      ladder,
      ladderLabel: LOL_ELO_LADDERS[ladder].label,
      season: latest.season,
      rating: latest.ratingAfter,
      mmr: latest.mmrAfter,
      tier: eloTierForRating(latest.ratingAfter),
      peak: Number(seasonPeak.peak),
      streak: { type: streakType ?? "W", count: streakCount },
      games,
      wins,
      losses: games - wins,
      history,
      seasons: seasonArchive.map((s) => ({
        season: s.season,
        startRating: s.startRating,
        finalRating: s.finalRating,
        finalMmr: s.finalMmr,
        peak: s.peak,
        games: s.games,
        wins: s.wins,
        losses: s.games - s.wins,
      })),
    });
  }

  return c.json({ ladders });
});

// ── GET /api/me/matches — personal match history ─────────
meRoutes.get("/api/me/matches", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const gameId = c.req.query("gameId") ?? "lol";
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 20), 1), 100);
  const offset = Math.max(Number(c.req.query("offset") ?? 0), 0);
  // Optional queue filter (e.g. 420 = ranked solo/duo, 440 = ranked flex);
  // omitted or invalid means "all queues", including normals/ARAM.
  const queueIdParam = Number(c.req.query("queueId"));
  const queueId = Number.isInteger(queueIdParam) && queueIdParam > 0 ? queueIdParam : undefined;

  const accounts = await db
    .select({ puuid: schema.linkedGameAccounts.puuid })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)));

  if (accounts.length === 0) return c.json({ matches: [], hasMore: false });

  const puuids = accounts.map((a) => a.puuid);
  // The build payload (items/perks) is excluded on purpose: rows load it on
  // demand through GET /api/me/matches/:matchId.
  const matches = await db
    .select({
      puuid: schema.personalMatches.puuid,
      matchId: schema.personalMatches.matchId,
      playedAt: schema.personalMatches.playedAt,
      durationSec: schema.personalMatches.durationSec,
      patch: schema.personalMatches.patch,
      queueId: schema.personalMatches.queueId,
      championId: schema.personalMatches.championId,
      championName: schema.personalMatches.championName,
      role: schema.personalMatches.role,
      win: schema.personalMatches.win,
      kills: schema.personalMatches.kills,
      deaths: schema.personalMatches.deaths,
      assists: schema.personalMatches.assists,
      stats: schema.personalMatches.stats,
      // Null for matches outside every personal ELO ladder (flex, ARAM, remakes).
      // Ladder queue sets are disjoint, so the (puuid, matchId) join is one row.
      eloAfter: schema.personalEloHistory.ratingAfter,
      eloDelta: schema.personalEloHistory.delta,
    })
    .from(schema.personalMatches)
    .leftJoin(
      schema.personalEloHistory,
      and(
        eq(schema.personalEloHistory.matchId, schema.personalMatches.matchId),
        eq(schema.personalEloHistory.puuid, schema.personalMatches.puuid),
      ),
    )
    .where(
      and(
        puuids.length === 1
          ? eq(schema.personalMatches.puuid, puuids[0])
          : inArray(schema.personalMatches.puuid, puuids),
        queueId !== undefined ? eq(schema.personalMatches.queueId, queueId) : undefined,
      ),
    )
    .orderBy(desc(schema.personalMatches.playedAt))
    .limit(limit + 1)
    .offset(offset);

  // limit+1 rows fetched so hasMore doesn't need a separate count query.
  const hasMore = matches.length > limit;
  const page = matches.slice(0, limit);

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

  return c.json({ matches: rated, hasMore });
});

// ── GET /api/me/matches/:matchId — build for one match, loaded on expand ──
meRoutes.get("/api/me/matches/:matchId", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const matchId = c.req.param("matchId");
  const gameId = c.req.query("gameId") ?? "lol";

  const accounts = await db
    .select({ puuid: schema.linkedGameAccounts.puuid, platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)));

  const puuids = accounts.map((a) => a.puuid);
  if (puuids.length === 0) return c.json({ error: "Match not found" }, 404);

  const [match] = await db
    .select({
      puuid: schema.personalMatches.puuid,
      items: schema.personalMatches.items,
      perks: schema.personalMatches.perks,
      itemEvents: schema.personalMatches.itemEvents,
    })
    .from(schema.personalMatches)
    .where(
      and(
        eq(schema.personalMatches.matchId, matchId),
        puuids.length === 1
          ? eq(schema.personalMatches.puuid, puuids[0])
          : inArray(schema.personalMatches.puuid, puuids),
      ),
    )
    .limit(1);

  if (!match) return c.json({ error: "Match not found" }, 404);

  // Matches synced before item events existed are backfilled on first expand.
  const account = accounts.find((a) => a.puuid === match.puuid);
  const build = account
    ? await ensureItemEventsBackfilled(gameId, match.puuid, account.platform, matchId, match)
    : match;

  return c.json({ match: { ...match, ...build } });
});

// ── GET /api/me/matches/:matchId/matchup — whole match, loaded on demand ──
meRoutes.get("/api/me/matches/:matchId/matchup", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const matchId = c.req.param("matchId");
  const gameId = c.req.query("gameId") ?? "lol";

  const accounts = await db
    .select({ puuid: schema.linkedGameAccounts.puuid, platform: schema.linkedGameAccounts.platform })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)));

  const puuids = accounts.map((a) => a.puuid);
  if (puuids.length === 0) return c.json({ error: "Match not found" }, 404);

  // Ownership check: only matches actually tracked for one of the caller's
  // linked accounts may trigger a live Riot fetch here.
  const [owned] = await db
    .select({ puuid: schema.personalMatches.puuid })
    .from(schema.personalMatches)
    .where(
      and(
        eq(schema.personalMatches.matchId, matchId),
        puuids.length === 1
          ? eq(schema.personalMatches.puuid, puuids[0])
          : inArray(schema.personalMatches.puuid, puuids),
      ),
    )
    .limit(1);
  if (!owned) return c.json({ error: "Match not found" }, 404);

  const account = accounts.find((a) => a.puuid === owned.puuid)!;
  const matchup = await fetchMatchupData(gameId, account.platform, matchId);
  if (!matchup) return c.json({ error: "Matchup not available" }, 503);

  return c.json({ matchup });
});
