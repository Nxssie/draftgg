import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, inArray, desc, isNull } from "drizzle-orm";
import type { QueuePort, RankedStanding } from "@draftgg/core";
import { AccountNotFoundError, registry } from "@draftgg/core";
import { importOracleElixirStats } from "./jobs/import-oracle-elixir";
import { importRankedPlayer } from "./jobs/import-ranked-player";
import { recomputeAllPersonalElo } from "./jobs/personal-sync";

/**
 * Admin HTTP routes mounted on the worker's health server (port 3002).
 * Protected by ADMIN_SECRET env var — if unset, all requests are allowed (dev only).
 * Usage:  curl -X POST http://localhost:3002/admin/catalog-sync \
 *           -H "Authorization: Bearer $ADMIN_SECRET"
 */
export function buildAdminRoutes(queue: QueuePort): Hono {
  const app = new Hono();

  app.use("/admin/*", async (c, next) => {
    const secret = process.env.ADMIN_SECRET;
    if (secret) {
      const auth = c.req.header("Authorization");
      if (auth !== `Bearer ${secret}`) {
        return c.json({ error: "Unauthorized" }, 401);
      }
    }
    return next();
  });

  // ── Catalog ───────────────────────────────────────────────────────────────

  app.post("/admin/catalog-sync", async (c) => {
    await queue.add("schedule-sync", {
      type: "schedule.sync",
      id: `schedule-sync-admin-${Date.now()}`,
      payload: {},
    });
    return c.json({ ok: true, message: "schedule-sync (+ catalog) enqueued" });
  });

  app.post("/admin/roster-sync", async (c) => {
    await queue.add("roster-sync", {
      type: "roster.sync",
      id: `roster-sync-admin-${Date.now()}`,
      payload: {},
    });
    return c.json({ ok: true, message: "roster-sync enqueued" });
  });

  app.post("/admin/personal-sync", async (c) => {
    await queue.add("personal-sync", {
      type: "personal.sync",
      id: `personal-sync-admin-${Date.now()}`,
      payload: {},
    });
    return c.json({ ok: true, message: "personal-sync enqueued" });
  });

  // ── Matchdays ─────────────────────────────────────────────────────────────

  app.get("/admin/matchdays", async (c) => {
    const gameId = c.req.query("gameId") ?? "lol";
    const limit = Math.min(Number(c.req.query("limit") ?? 20), 100);

    const rows = await db
      .select({
        id: schema.matchdays.id,
        gameweekNumber: schema.matchdays.gameweekNumber,
        status: schema.matchdays.status,
        lockAt: schema.matchdays.lockAt,
        splitSlug: schema.splits.slug,
        leagueName: schema.leagues.name,
      })
      .from(schema.matchdays)
      .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
      .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
      .where(eq(schema.leagues.gameId, gameId))
      .orderBy(desc(schema.matchdays.lockAt))
      .limit(limit);

    return c.json({ matchdays: rows });
  });

  // ── Prices ────────────────────────────────────────────────────────────────

  app.post("/admin/price-recalc", async (c) => {
    const body = await c.req.json<{ nextMatchdayId: string; fromMatchdayId?: string }>();
    const { nextMatchdayId, fromMatchdayId } = body;

    if (!nextMatchdayId) {
      return c.json({ error: "nextMatchdayId is required" }, 400);
    }

    // Verify the matchday exists
    const [md] = await db
      .select({ id: schema.matchdays.id, status: schema.matchdays.status })
      .from(schema.matchdays)
      .where(eq(schema.matchdays.id, nextMatchdayId))
      .limit(1);

    if (!md) {
      return c.json({ error: `Matchday ${nextMatchdayId} not found` }, 404);
    }

    await queue.add("price-recalc", {
      type: "price.recalc",
      id: `price-recalc-admin-${nextMatchdayId}-${Date.now()}`,
      payload: { nextMatchdayId, fromMatchdayId: fromMatchdayId ?? null },
    });

    return c.json({
      ok: true,
      message: `price-recalc enqueued for matchday ${nextMatchdayId}`,
      matchday: md,
    });
  });

  // ── Scoring ───────────────────────────────────────────────────────────────

  app.post("/admin/score-lineups", async (c) => {
    const body = await c.req.json<{ matchdayId: string }>();
    const { matchdayId } = body;
    if (!matchdayId) return c.json({ error: "matchdayId is required" }, 400);

    await queue.add("score-lineups", {
      type: "score.lineups",
      id: `score-lineups-admin-${matchdayId}-${Date.now()}`,
      payload: { matchdayId },
    });
    return c.json({ ok: true, message: `score-lineups enqueued for ${matchdayId}` });
  });

  // ── Stats ─────────────────────────────────────────────────────────────────

  app.post("/admin/stats-fetch", async (c) => {
    const body = await c.req.json<{ matchId: string; isFinal?: boolean }>();
    const { matchId, isFinal = true } = body;
    if (!matchId) return c.json({ error: "matchId is required" }, 400);

    const [match] = await db
      .select({ matchdayId: schema.matches.matchdayId })
      .from(schema.matches)
      .where(eq(schema.matches.id, matchId))
      .limit(1);

    if (!match) return c.json({ error: `Match ${matchId} not found` }, 404);

    await queue.add("stats-fetch", {
      type: isFinal ? "stats.fetch.final" : "stats.live.poll",
      id: `stats-fetch-admin-${matchId}-${Date.now()}`,
      payload: { matchId, matchdayId: match.matchdayId, isFinal },
    });
    return c.json({ ok: true, message: `stats-fetch enqueued for match ${matchId}` });
  });

  // Enqueue stats-fetch for every "final" match with no stats yet — needed once
  // for matches that were imported as already-completed history (catalog-sync's
  // own transition detection only catches matches going final *during* a sync).
  app.post("/admin/backfill-stats", async (c) => {
    const unscored = await db
      .select({ id: schema.matches.id, matchdayId: schema.matches.matchdayId })
      .from(schema.matches)
      .leftJoin(schema.playerMatchStats, eq(schema.playerMatchStats.matchId, schema.matches.id))
      .where(and(eq(schema.matches.status, "final"), isNull(schema.playerMatchStats.playerId)));

    for (const m of unscored) {
      await queue.add("stats-fetch", {
        type: "stats.fetch.final",
        id: `stats-final-${m.id}`,
        payload: { matchId: m.id, matchdayId: m.matchdayId, isFinal: true },
      });
    }

    return c.json({ ok: true, message: `${unscored.length} stats-fetch jobs enqueued` });
  });

  // Import per-player match stats from a downloaded Oracle's Elixir season
  // CSV (oracleselixir.com/tools/downloads) — the path must be readable by
  // the worker container (mount the download into it first).
  app.post("/admin/import-oracle-elixir", async (c) => {
    const body = await c.req.json<{ csvPath: string }>();
    if (!body.csvPath) return c.json({ error: "csvPath is required" }, 400);

    const result = await importOracleElixirStats(body.csvPath, queue);
    return c.json({ ok: true, ...result });
  });

  // Full Oracle's Elixir sync: download the season CSV from Drive + import.
  app.post("/admin/oracle-elixir-sync", async (c) => {
    await queue.add("oracle-elixir-sync", {
      type: "oracle-elixir.sync",
      id: `oracle-elixir-sync-admin-${Date.now()}`,
      payload: {},
    });
    return c.json({ ok: true, message: "oracle-elixir.sync enqueued" });
  });

  // ── Ranked ─────────────────────────────────────────────────────────────

  // Add a summoner to the ranked leaderboard without them linking an account:
  // creates a placeholder user + linked account and snapshots their standings
  // synchronously (same pattern as import-oracle-elixir). Accepts
  // `{ riotId: "gameName#tagLine" }` or explicit gameName/tagLine fields.
  app.post("/admin/import-ranked-player", async (c) => {
    const body = await c.req
      .json<{ riotId?: string; gameName?: string; tagLine?: string; platform?: string }>()
      .catch(() => null);
    if (!body) return c.json({ error: "JSON body required" }, 400);

    let gameName = body.gameName?.trim() ?? "";
    let tagLine = body.tagLine?.trim() ?? "";
    if (!gameName && typeof body.riotId === "string") {
      const m = body.riotId.trim().match(/^(.*)#([^#]+)$/);
      if (!m) return c.json({ error: "riotId must be 'gameName#tagLine'" }, 400);
      gameName = m[1].trim();
      tagLine = m[2].trim();
    }
    const platform = (body.platform ?? "euw1").trim().toLowerCase();
    if (!gameName || !tagLine) return c.json({ error: "gameName and tagLine are required" }, 400);

    const provider = registry.getPlugin("lol").personalProvider;
    if (!provider) {
      return c.json({ error: "RIOT_API_KEY missing — personal provider not configured" }, 503);
    }
    if (!provider.platforms.includes(platform)) {
      return c.json({ error: `Unknown platform: ${platform}` }, 400);
    }

    let result;
    try {
      result = await importRankedPlayer({ gameName, tagLine, platform });
    } catch (err) {
      if (err instanceof AccountNotFoundError) {
        return c.json({ error: `Riot account not found: ${gameName}#${tagLine}` }, 404);
      }
      throw err;
    }

    return c.json({
      ok: true,
      created: result.created,
      user: { id: result.userId, displayName: result.displayName },
      account: {
        gameName: result.gameName,
        tagLine: result.tagLine,
        platform: result.platform,
        region: result.region,
      },
      standings: result.standings,
    });
  });

  // ── Ranked ─────────────────────────────────────────────────────────────

  // Tracked players = users without a Discord binding (imported ghosts), with
  // their linked accounts and current standings. Admin list for the UI.
  app.get("/admin/tracked-players", async (c) => {
    const players = await db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        profileIconId: schema.linkedGameAccounts.profileIconId,
        gameId: schema.linkedGameAccounts.gameId,
        platform: schema.linkedGameAccounts.platform,
        region: schema.linkedGameAccounts.region,
        gameName: schema.linkedGameAccounts.gameName,
        tagLine: schema.linkedGameAccounts.tagLine,
        puuid: schema.linkedGameAccounts.puuid,
        lastSyncAt: schema.linkedGameAccounts.lastSyncAt,
      })
      .from(schema.users)
      .innerJoin(schema.linkedGameAccounts, eq(schema.linkedGameAccounts.userId, schema.users.id))
      .where(isNull(schema.users.discordId));

    const standingsByPuuid = new Map<string, RankedStanding[]>();
    if (players.length > 0) {
      const standings = await db
        .select({
          puuid: schema.rankedStandings.puuid,
          queueType: schema.rankedStandings.queueType,
          tier: schema.rankedStandings.tier,
          rank: schema.rankedStandings.rank,
          leaguePoints: schema.rankedStandings.leaguePoints,
          wins: schema.rankedStandings.wins,
          losses: schema.rankedStandings.losses,
        })
        .from(schema.rankedStandings)
        .where(inArray(schema.rankedStandings.puuid, players.map((p) => p.puuid)));
      for (const s of standings) {
        const list = standingsByPuuid.get(s.puuid) ?? [];
        list.push(s);
        standingsByPuuid.set(s.puuid, list);
      }
    }

    return c.json({
      players: players.map((p) => ({ ...p, standings: standingsByPuuid.get(p.puuid) ?? [] })),
    });
  });

  // Remove a tracked player: standings + linked account, and the user row
  // when it's a ghost (discordId null). Bound users keep their profile — only
  // the game account and standings are removed.
  app.post("/admin/delete-ranked-player", async (c) => {
    const body = await c.req
      .json<{ puuid?: string; gameName?: string; tagLine?: string; platform?: string }>()
      .catch(() => null);
    if (!body) return c.json({ error: "JSON body required" }, 400);

    let account;
    if (body.puuid) {
      [account] = await db
        .select()
        .from(schema.linkedGameAccounts)
        .where(eq(schema.linkedGameAccounts.puuid, body.puuid))
        .limit(1);
    } else if (body.gameName && body.tagLine && body.platform) {
      [account] = await db
        .select()
        .from(schema.linkedGameAccounts)
        .where(
          and(
            eq(schema.linkedGameAccounts.gameName, body.gameName),
            eq(schema.linkedGameAccounts.tagLine, body.tagLine),
            eq(schema.linkedGameAccounts.platform, body.platform.toLowerCase()),
          ),
        )
        .limit(1);
    } else {
      return c.json({ error: "puuid or gameName+tagLine+platform required" }, 400);
    }
    if (!account) return c.json({ error: "Account not found" }, 404);

    const [user] = await db
      .select({ discordId: schema.users.discordId })
      .from(schema.users)
      .where(eq(schema.users.id, account.userId))
      .limit(1);
    const ghost = user?.discordId === null;

    await db.delete(schema.personalMatches).where(eq(schema.personalMatches.puuid, account.puuid));
    await db.delete(schema.personalEloHistory).where(eq(schema.personalEloHistory.puuid, account.puuid));
    await db.delete(schema.personalEloSeasons).where(eq(schema.personalEloSeasons.puuid, account.puuid));
    await db.delete(schema.rankedStandings).where(eq(schema.rankedStandings.puuid, account.puuid));
    await db.delete(schema.rankedLpHistory).where(eq(schema.rankedLpHistory.puuid, account.puuid));
    await db
      .delete(schema.linkedGameAccounts)
      .where(
        and(
          eq(schema.linkedGameAccounts.userId, account.userId),
          eq(schema.linkedGameAccounts.gameId, account.gameId),
          eq(schema.linkedGameAccounts.platform, account.platform),
        ),
      );
    if (ghost) {
      await db.delete(schema.users).where(eq(schema.users.id, account.userId));
    }

    // Removing an account shrinks matches and history equally, so the fold's
    // dirty check stays clean — but surviving ladders referenced the deleted
    // puuid. Force one recompute so their expected scores forget it.
    try {
      await recomputeAllPersonalElo({ force: true });
    } catch (err) {
      console.warn("⚠️ post-unlink elo recompute failed:", err);
    }

    return c.json({
      ok: true,
      gameName: account.gameName,
      tagLine: account.tagLine,
      userDeleted: ghost,
      accountDeleted: true,
      standingsDeleted: true,
    });
  });

  // ── Overview ──────────────────────────────────────────────────────────────

  app.get("/admin/overview", async (c) => {
    const gameId = c.req.query("gameId") ?? "lol";

    const [leagueCount] = await db
      .select({ count: schema.leagues.id })
      .from(schema.leagues)
      .where(eq(schema.leagues.gameId, gameId));

    const matchdayCounts = await db
      .select({ status: schema.matchdays.status })
      .from(schema.matchdays)
      .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
      .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
      .where(eq(schema.leagues.gameId, gameId));

    const byStatus = matchdayCounts.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = (acc[row.status] ?? 0) + 1;
      return acc;
    }, {});

    const [matchCount] = await db.select({ id: schema.matches.id }).from(schema.matches).limit(1);
    const [playerCount] = await db
      .select({ id: schema.players.id })
      .from(schema.players)
      .where(eq(schema.players.gameId, gameId))
      .limit(1);

    const activeMatchday = await db
      .select({ id: schema.matchdays.id, status: schema.matchdays.status, lockAt: schema.matchdays.lockAt })
      .from(schema.matchdays)
      .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
      .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
      .where(
        and(
          eq(schema.leagues.gameId, gameId),
          inArray(schema.matchdays.status, ["draft", "open"]),
        ),
      )
      .orderBy(schema.matchdays.lockAt)
      .limit(1);

    return c.json({
      gameId,
      leagues: leagueCount ? 1 : 0,
      matchdays: byStatus,
      hasMatches: !!matchCount,
      hasPlayers: !!playerCount,
      nextMatchday: activeMatchday[0] ?? null,
    });
  });

  return app;
}
