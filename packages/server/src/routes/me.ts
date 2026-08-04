import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, inArray } from "drizzle-orm";
import { AccountNotFoundError, registry } from "@draftgg/core";
import { computePersonalMatchRating, type LolPersonalStats } from "@draftgg/game-lol";
import { getUser } from "./auth";
import { enqueue } from "../lib/queue";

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
    { userId: user.id, gameId, platform },
    `personal-account-sync-${account.puuid}`,
  );

  return c.json({ ok: true });
});

// ── GET /api/me/matches — personal match history ─────────
meRoutes.get("/api/me/matches", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const gameId = c.req.query("gameId") ?? "lol";
  const limit = Math.min(Number(c.req.query("limit") ?? 20), 100);
  const offset = Math.max(Number(c.req.query("offset") ?? 0), 0);

  const accounts = await db
    .select({ puuid: schema.linkedGameAccounts.puuid })
    .from(schema.linkedGameAccounts)
    .where(and(eq(schema.linkedGameAccounts.userId, user.id), eq(schema.linkedGameAccounts.gameId, gameId)));

  if (accounts.length === 0) return c.json({ matches: [] });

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
      puuids.length === 1
        ? eq(schema.personalMatches.puuid, puuids[0])
        : inArray(schema.personalMatches.puuid, puuids),
    )
    .orderBy(desc(schema.personalMatches.playedAt))
    .limit(limit)
    .offset(offset);

  const rated =
    gameId === "lol"
      ? matches.map((m) => ({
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
      : matches.map((m) => ({ ...m, rating: null }));

  return c.json({ matches: rated });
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
  if (match.itemEvents.length === 0) {
    const account = accounts.find((a) => a.puuid === match.puuid);
    const provider = registry.getPlugin(gameId).personalProvider;
    if (account && provider) {
      try {
        const fresh = await provider.fetchPersonalMatch({ puuid: match.puuid, platform: account.platform, matchId });
        await db
          .update(schema.personalMatches)
          .set({ items: fresh.items, perks: fresh.perks, itemEvents: fresh.itemEvents })
          .where(and(eq(schema.personalMatches.puuid, match.puuid), eq(schema.personalMatches.matchId, matchId)));
        match.items = fresh.items;
        match.perks = fresh.perks;
        match.itemEvents = fresh.itemEvents;
      } catch (err) {
        console.warn(`⚠️ item events backfill failed for ${matchId}:`, err);
      }
    }
  }

  return c.json({ match });
});
