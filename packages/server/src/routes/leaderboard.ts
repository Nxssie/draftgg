import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc } from "drizzle-orm";

export const leaderboardRoutes = new Hono();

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
