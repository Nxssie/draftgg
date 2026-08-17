import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, gte, inArray } from "drizzle-orm";
import { AccountNotFoundError, registry } from "@draftgg/core";
import { computePersonalMatchRating, type LolPersonalStats } from "@draftgg/game-lol";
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
    })
    .from(schema.personalMatches)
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

// ── GET /api/me/ranked-summary — standing + LP history for the MMR card ──
// Same shape as the public player-detail route in leaderboard.ts, scoped to
// the caller's own linked account instead of a :puuid param.
meRoutes.get("/api/me/ranked-summary", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const gameId = c.req.query("gameId") ?? "lol";

  let plugin;
  try {
    plugin = registry.getPlugin(gameId);
  } catch {
    return c.json({ error: `Unknown game: ${gameId}` }, 404);
  }

  const queues = plugin.rankedQueues ?? [];
  if (queues.length === 0) {
    return c.json({ error: `Ranked tracking not available for game ${gameId}` }, 404);
  }

  const queue = c.req.query("queue") ?? queues[0].id;
  if (!queues.some((q) => q.id === queue)) {
    return c.json({ error: `Unknown queue: ${queue}` }, 400);
  }

  // days is validated against the fixed chart windows (7/30/60/90), never an
  // arbitrary range — same rule as the public player-detail route.
  const days = Number(c.req.query("days") ?? "30");
  if (![7, 30, 60, 90].includes(days)) {
    return c.json({ error: "Invalid days — must be one of 7, 30, 60, 90" }, 400);
  }

  // A user can link more than one platform for the same game; the MMR card
  // tracks a single ladder, so use the earliest-linked account as the
  // primary one, like the rest of the "me" pages implicitly assume.
  const [account] = await db
    .select({ puuid: schema.linkedGameAccounts.puuid })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)))
    .orderBy(schema.linkedGameAccounts.linkedAt)
    .limit(1);

  if (!account) {
    return c.json({ gameId, queue, queues, standing: null, history: [], rankedMatches: [] });
  }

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
        eq(schema.rankedStandings.puuid, account.puuid),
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
        eq(schema.rankedLpHistory.puuid, account.puuid),
        eq(schema.rankedLpHistory.queueType, queue),
        eq(schema.rankedLpHistory.gameId, gameId),
        gte(schema.rankedLpHistory.snapshotAt, since),
      ),
    )
    .orderBy(schema.rankedLpHistory.snapshotAt)
    .limit(1000);

  // Ranked-only, chronological W/L for the recent-form signal in the MMR
  // trend verdict — mirrors the public route's rankedMatches query.
  const rankedQueueId = plugin.rankedQueueMatchIds?.[queue];
  const rankedMatches =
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
              eq(schema.personalMatches.puuid, account.puuid),
              eq(schema.personalMatches.queueId, rankedQueueId),
              gte(schema.personalMatches.playedAt, since),
            ),
          )
          .orderBy(schema.personalMatches.playedAt)
          .limit(500);

  return c.json({ gameId, queue, queues, standing: standing ?? null, history, rankedMatches });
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
