import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, inArray, sql } from "drizzle-orm";
import { registry, relativePricingPolicy } from "@draftgg/core";

export const catalogRoutes = new Hono();

// ── GET /api/games — list registered games ───────────────
catalogRoutes.get("/api/games", (c) => {
  const plugins = registry.listPlugins();
  return c.json({
    games: plugins.map((p) => ({
      id: p.gameId,
      slug: p.slug,
      name: p.name,
      rosterShape: p.rosterShape,
    })),
  });
});

// ── GET /api/games/:gameId/leagues — competitive leagues for a game ──
// (LEC, LCS...) — used to scope a fantasy league's draft pool + gameweeks.
catalogRoutes.get("/api/games/:gameId/leagues", async (c) => {
  const { gameId } = c.req.param();
  const leagues = await db
    .select()
    .from(schema.leagues)
    .where(eq(schema.leagues.gameId, gameId))
    .orderBy(schema.leagues.tier, schema.leagues.name);

  return c.json({ leagues });
});

// ── GET /api/games/:gameId/players — players for a game ──
// ?matchdayId= includes player prices for that matchday (left join)
// ?leagueId= scopes to teams playing in that competitive league (by region)
catalogRoutes.get("/api/games/:gameId/players", async (c) => {
  const { gameId } = c.req.param();
  const matchdayId = c.req.query("matchdayId");
  const leagueId = c.req.query("leagueId");

  const conditions = [eq(schema.players.gameId, gameId)];
  if (leagueId) {
    const [league] = await db
      .select({ region: schema.leagues.region })
      .from(schema.leagues)
      .where(eq(schema.leagues.id, leagueId))
      .limit(1);
    if (!league) return c.json({ error: `Unknown league: ${leagueId}` }, 400);
    conditions.push(eq(schema.teams.region, league.region));
  }

  // Aggregate recent scoring for card stats (avg points + games played)
  const scoreAgg = db
    .select({
      playerId: schema.playerGameweekScores.playerId,
      avgPoints: sql<number>`avg(${schema.playerGameweekScores.points})`.as("avg_points"),
      gamesPlayed: sql<number>`count(*)`.as("games_played"),
    })
    .from(schema.playerGameweekScores)
    .groupBy(schema.playerGameweekScores.playerId)
    .as("score_agg");

  const players = await db
    .select({
      id: schema.players.id,
      gameId: schema.players.gameId,
      handle: schema.players.handle,
      firstName: schema.players.firstName,
      lastName: schema.players.lastName,
      position: schema.players.position,
      currentTeamId: schema.players.currentTeamId,
      imageUrl: schema.players.imageUrl,
      createdAt: schema.players.createdAt,
      teamName: schema.teams.name,
      teamAcronym: schema.teams.acronym,
      teamRegion: schema.teams.region,
      // Unpriced players fall back to base price (kept in sync with lineup save)
      price: matchdayId
        ? sql<number>`coalesce(${schema.playerPrices.price}, ${relativePricingPolicy.basePrice})`
        : sql<null>`NULL`,
      previousPrice: matchdayId ? schema.playerPrices.previousPrice : sql<null>`NULL`,
      avgPoints: scoreAgg.avgPoints,
      gamesPlayed: scoreAgg.gamesPlayed,
    })
    .from(schema.players)
    .leftJoin(schema.teams, eq(schema.players.currentTeamId, schema.teams.id))
    .leftJoin(
      schema.playerPrices,
      matchdayId
        ? and(eq(schema.playerPrices.playerId, schema.players.id), eq(schema.playerPrices.matchdayId, matchdayId))
        : sql`false`,
    )
    .leftJoin(scoreAgg, eq(scoreAgg.playerId, schema.players.id))
    .where(and(...conditions))
    .orderBy(schema.players.handle);

  return c.json({ players });
});

// ── GET /api/games/:gameId/matchdays — list all matchdays for a game ──
catalogRoutes.get("/api/games/:gameId/matchdays", async (c) => {
  const { gameId } = c.req.param();
  const limit = Math.min(Number(c.req.query("limit") ?? 100), 200);
  const statusFilter = c.req.query("status");
  const leagueId = c.req.query("leagueId");

  const conditions = [eq(schema.leagues.gameId, gameId)];
  if (statusFilter) {
    const statuses = statusFilter.split(",").map((s) => s.trim()).filter(Boolean);
    conditions.push(inArray(schema.matchdays.status, statuses));
  }
  if (leagueId) {
    conditions.push(eq(schema.leagues.id, leagueId));
  }

  const rows = await db
    .select({
      id: schema.matchdays.id,
      splitId: schema.matchdays.splitId,
      gameweekNumber: schema.matchdays.gameweekNumber,
      lockAt: schema.matchdays.lockAt,
      status: schema.matchdays.status,
      startsAt: schema.matchdays.startsAt,
      endsAt: schema.matchdays.endsAt,
      splitSlug: schema.splits.slug,
      leagueName: schema.leagues.name,
    })
    .from(schema.matchdays)
    .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
    .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
    .where(and(...conditions))
    .orderBy(schema.matchdays.lockAt)
    .limit(limit);

  return c.json({ matchdays: rows });
});

// ── GET /api/games/:gameId/matchdays/active — current open matchday ──
// ?leagueId= scopes to a specific competitive league
catalogRoutes.get("/api/games/:gameId/matchdays/active", async (c) => {
  const { gameId } = c.req.param();
  const leagueId = c.req.query("leagueId");

  const conditions = [
    eq(schema.leagues.gameId, gameId),
    inArray(schema.matchdays.status, ["draft", "open"]),
  ];
  if (leagueId) conditions.push(eq(schema.leagues.id, leagueId));

  const [matchday] = await db
    .select({
      id: schema.matchdays.id,
      splitId: schema.matchdays.splitId,
      gameweekNumber: schema.matchdays.gameweekNumber,
      lockAt: schema.matchdays.lockAt,
      status: schema.matchdays.status,
      startsAt: schema.matchdays.startsAt,
      endsAt: schema.matchdays.endsAt,
    })
    .from(schema.matchdays)
    .innerJoin(schema.splits, eq(schema.matchdays.splitId, schema.splits.id))
    .innerJoin(schema.leagues, eq(schema.splits.leagueId, schema.leagues.id))
    .where(and(...conditions))
    .orderBy(schema.matchdays.lockAt)
    .limit(1);

  return c.json({ matchday: matchday ?? null });
});

// ── GET /api/games/:gameId/teams — teams for a game ──────
catalogRoutes.get("/api/games/:gameId/teams", async (c) => {
  const { gameId } = c.req.param();
  const teams = await db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.gameId, gameId))
    .orderBy(schema.teams.name);

  return c.json({ teams });
});

// ── GET /api/leagues — list fantasy leagues ───────────────
catalogRoutes.get("/api/leagues", async (c) => {
  const leagues = await db
    .select()
    .from(schema.fantasyLeagues)
    .orderBy(desc(schema.fantasyLeagues.createdAt));

  return c.json({ leagues });
});

// ── GET /api/leagues/me — leagues the current user belongs to ──
catalogRoutes.get("/api/leagues/me", async (c) => {
  const { getUser } = await import("./auth");
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const memberships = await db
    .select({ leagueId: schema.leagueMemberships.leagueId, role: schema.leagueMemberships.role })
    .from(schema.leagueMemberships)
    .where(eq(schema.leagueMemberships.userId, user.id));

  if (!memberships.length) return c.json({ leagues: [] });

  const ids = memberships.map((m) => m.leagueId);
  const roleMap = new Map(memberships.map((m) => [m.leagueId, m.role]));

  const [leagues, counts] = await Promise.all([
    db
      .select({
        id: schema.fantasyLeagues.id,
        name: schema.fantasyLeagues.name,
        type: schema.fantasyLeagues.type,
        gameId: schema.fantasyLeagues.gameId,
        leagueId: schema.fantasyLeagues.leagueId,
        joinCode: schema.fantasyLeagues.joinCode,
        createdAt: schema.fantasyLeagues.createdAt,
        leagueSlug: schema.leagues.slug,
        leagueName: schema.leagues.name,
      })
      .from(schema.fantasyLeagues)
      .innerJoin(schema.leagues, eq(schema.fantasyLeagues.leagueId, schema.leagues.id))
      .where(inArray(schema.fantasyLeagues.id, ids))
      .orderBy(desc(schema.fantasyLeagues.createdAt)),
    db
      .select({
        leagueId: schema.leagueMemberships.leagueId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.leagueMemberships)
      .where(inArray(schema.leagueMemberships.leagueId, ids))
      .groupBy(schema.leagueMemberships.leagueId),
  ]);

  const countMap = new Map(counts.map((r) => [r.leagueId, r.count]));

  return c.json({
    leagues: leagues.map((l) => ({
      ...l,
      memberCount: countMap.get(l.id) ?? 0,
      role: roleMap.get(l.id),
    })),
  });
});

// ── GET /api/leagues/:id — single league with members ────
catalogRoutes.get("/api/leagues/:id", async (c) => {
  const { id } = c.req.param();
  const [league] = await db
    .select()
    .from(schema.fantasyLeagues)
    .where(eq(schema.fantasyLeagues.id, id))
    .limit(1);

  if (!league) return c.json({ error: "League not found" }, 404);

  const members = await db
    .select({
      userId: schema.leagueMemberships.userId,
      role: schema.leagueMemberships.role,
      joinedAt: schema.leagueMemberships.joinedAt,
      username: schema.users.username,
      displayName: schema.users.displayName,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.leagueMemberships)
    .innerJoin(schema.users, eq(schema.leagueMemberships.userId, schema.users.id))
    .where(eq(schema.leagueMemberships.leagueId, id));

  return c.json({ league, members });
});

// ── DELETE /api/leagues/:id — owner-only, cascades lineups/members/scores ──
catalogRoutes.delete("/api/leagues/:id", async (c) => {
  const { getUser } = await import("./auth");
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const { id } = c.req.param();
  const [league] = await db
    .select({ createdBy: schema.fantasyLeagues.createdBy })
    .from(schema.fantasyLeagues)
    .where(eq(schema.fantasyLeagues.id, id))
    .limit(1);

  if (!league) return c.json({ error: "League not found" }, 404);
  if (league.createdBy !== user.id) {
    return c.json({ error: "Only the league owner can delete this league" }, 403);
  }

  await db.delete(schema.fantasyLeagues).where(eq(schema.fantasyLeagues.id, id));

  return c.json({ ok: true });
});

// ── POST /api/leagues — create a fantasy league ──────────
catalogRoutes.post("/api/leagues", async (c) => {
  const { getUser } = await import("./auth");
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const body = await c.req.json();
  const { name, gameId, leagueId, type, joinCode } = body;

  if (!name || !gameId || !leagueId) {
    return c.json({ error: "name, gameId and leagueId required" }, 400);
  }

  if (!registry.hasPlugin(gameId)) {
    return c.json({ error: `Unknown game: ${gameId}` }, 400);
  }

  const [league] = await db
    .select({ id: schema.leagues.id })
    .from(schema.leagues)
    .where(and(eq(schema.leagues.id, leagueId), eq(schema.leagues.gameId, gameId)))
    .limit(1);
  if (!league) return c.json({ error: `Unknown league: ${leagueId}` }, 400);

  const id = crypto.randomUUID();
  const joinCodeFinal = type === "private" ? (joinCode ?? crypto.randomUUID().slice(0, 8)) : null;

  await db.insert(schema.fantasyLeagues).values({
    id,
    name,
    type: type ?? "private",
    gameId,
    leagueId,
    joinCode: joinCodeFinal,
    scoringRuleSetId: null,
    createdBy: user.id,
  });

  // Auto-add creator as owner
  await db.insert(schema.leagueMemberships).values({
    leagueId: id,
    userId: user.id,
    role: "owner",
  });

  return c.json({ id, joinCode: joinCodeFinal }, 201);
});

// ── POST /api/leagues/join — join via code ───────────────
catalogRoutes.post("/api/leagues/join", async (c) => {
  const { getUser } = await import("./auth");
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const { joinCode } = await c.req.json();
  if (!joinCode) return c.json({ error: "joinCode required" }, 400);

  const [league] = await db
    .select()
    .from(schema.fantasyLeagues)
    .where(eq(schema.fantasyLeagues.joinCode, joinCode))
    .limit(1);

  if (!league) return c.json({ error: "Invalid join code" }, 404);

  // Check not already member
  const [existing] = await db
    .select()
    .from(schema.leagueMemberships)
    .where(
      and(
        eq(schema.leagueMemberships.leagueId, league.id),
        eq(schema.leagueMemberships.userId, user.id),
      ),
    )
    .limit(1);

  if (existing) return c.json({ error: "Already a member" }, 409);

  await db.insert(schema.leagueMemberships).values({
    leagueId: league.id,
    userId: user.id,
    role: "member",
  });

  return c.json({ leagueId: league.id, name: league.name });
});

// ── GET /api/matchdays/:id — matchday with matches (includes team names) ──
catalogRoutes.get("/api/matchdays/:id", async (c) => {
  const { id } = c.req.param();
  const [matchday] = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.id, id))
    .limit(1);

  if (!matchday) return c.json({ error: "Matchday not found" }, 404);

  const matches = await db
    .select()
    .from(schema.matches)
    .where(eq(schema.matches.matchdayId, id))
    .orderBy(schema.matches.startedAt);

  // Collect unique team ids from matches (no Drizzle alias needed for self-join)
  const teamIds = new Set<string>();
  for (const m of matches) {
    teamIds.add(m.team1Id);
    teamIds.add(m.team2Id);
  }
  const teams = teamIds.size > 0
    ? await db
        .select({ id: schema.teams.id, name: schema.teams.name, acronym: schema.teams.acronym })
        .from(schema.teams)
        .where(inArray(schema.teams.id, [...teamIds]))
    : [];
  const teamMap = Object.fromEntries(teams.map((t) => [t.id, { name: t.name, acronym: t.acronym }]));

  const matchesWithTeams = matches.map((m) => ({
    ...m,
    team1: teamMap[m.team1Id] ?? null,
    team2: teamMap[m.team2Id] ?? null,
  }));

  // Include split + league info for the header
  const [splitInfo] = matchday.splitId
    ? await db.select({ id: schema.splits.id, slug: schema.splits.slug, name: schema.splits.name, leagueId: schema.splits.leagueId }).from(schema.splits).where(eq(schema.splits.id, matchday.splitId)).limit(1)
    : [];
  let leagueInfo = null;
  if (splitInfo?.leagueId) {
    const [row] = await db.select({ id: schema.leagues.id, slug: schema.leagues.slug, name: schema.leagues.name }).from(schema.leagues).where(eq(schema.leagues.id, splitInfo.leagueId)).limit(1);
    leagueInfo = row;
  }

  return c.json({ matchday, matches: matchesWithTeams, split: splitInfo ?? null, league: leagueInfo });
});
