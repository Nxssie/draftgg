import { Hono } from "hono";
import { db, schema } from "@draftgg/db";
import { eq, and, desc, inArray } from "drizzle-orm";
import { getUser } from "./auth";
import { registry, relativePricingPolicy } from "@draftgg/core";

export const lineupRoutes = new Hono();

// ── GET /api/lineups?leagueId=&matchdayId= — user's lineups ─
lineupRoutes.get("/api/lineups", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const leagueId = c.req.query("leagueId");
  const matchdayId = c.req.query("matchdayId");

  const conditions = [eq(schema.lineups.userId, user.id)];
  if (leagueId) conditions.push(eq(schema.lineups.leagueId, leagueId));
  if (matchdayId) conditions.push(eq(schema.lineups.matchdayId, matchdayId));

  const lineups = await db
    .select()
    .from(schema.lineups)
    .where(and(...conditions))
    .orderBy(desc(schema.lineups.createdAt));

  // Attach slots to each lineup
  const lineupIds = lineups.map((l) => l.id);
  const allSlots =
    lineupIds.length > 0
      ? await db
          .select()
          .from(schema.lineupSlots)
          .where(
            lineupIds.length === 1
              ? eq(schema.lineupSlots.lineupId, lineupIds[0])
              : inArray(schema.lineupSlots.lineupId, lineupIds),
          )
      : [];

  const slotsByLineup = new Map<string, typeof allSlots>();
  for (const slot of allSlots) {
    const list = slotsByLineup.get(slot.lineupId) ?? [];
    list.push(slot);
    slotsByLineup.set(slot.lineupId, list);
  }

  return c.json({
    lineups: lineups.map((l) => ({
      ...l,
      slots: slotsByLineup.get(l.id) ?? [],
    })),
  });
});

// ── POST /api/lineups — create or update a lineup ────────
lineupRoutes.post("/api/lineups", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const body = await c.req.json();
  const { leagueId, matchdayId, slots } = body;

  if (!leagueId || !matchdayId || !slots?.length) {
    return c.json({ error: "leagueId, matchdayId, and slots required" }, 400);
  }

  // Validate matchday is open (not locked/finalized)
  const [matchday] = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.id, matchdayId))
    .limit(1);

  if (!matchday) return c.json({ error: "Matchday not found" }, 404);
  if (matchday.status !== "draft" && matchday.status !== "open") {
    return c.json({ error: "Matchday is locked or finalized" }, 400);
  }
  if (matchday.lockAt <= Math.floor(Date.now() / 1000)) {
    return c.json({ error: "Matchday has already locked" }, 400);
  }

  // Validate against roster shape
  const [league] = await db
    .select()
    .from(schema.fantasyLeagues)
    .where(eq(schema.fantasyLeagues.id, leagueId))
    .limit(1);

  if (!league) return c.json({ error: "League not found" }, 404);

  const shape = registry.getRosterShape(league.gameId);
  if (slots.length !== shape.slots.length) {
    return c.json(
      { error: `Expected ${shape.slots.length} slots, got ${slots.length}` },
      400,
    );
  }

  // Price slots server-side — never trust client-sent prices.
  // Players without a computed price for this matchday cost the base price.
  const slotPlayerIds = slots
    .map((s: { playerId: string | null }) => s.playerId)
    .filter(Boolean) as string[];
  const priceRows =
    slotPlayerIds.length > 0
      ? await db
          .select({
            playerId: schema.playerPrices.playerId,
            price: schema.playerPrices.price,
          })
          .from(schema.playerPrices)
          .where(
            and(
              inArray(schema.playerPrices.playerId, slotPlayerIds),
              eq(schema.playerPrices.matchdayId, matchdayId),
            ),
          )
      : [];
  const priceByPlayer = new Map(priceRows.map((r) => [r.playerId, r.price]));
  const pricedSlots = slots.map((s: { playerId: string | null }) => ({
    ...s,
    priceAtLock: s.playerId
      ? (priceByPlayer.get(s.playerId) ?? relativePricingPolicy.basePrice)
      : 0,
  }));

  // Validate budget
  let totalSpend = 0;
  for (const slot of pricedSlots) {
    totalSpend += slot.priceAtLock;
  }
  if (totalSpend > shape.budget) {
    return c.json(
      { error: `Budget exceeded: ${totalSpend} / ${shape.budget}` },
      400,
    );
  }

  // Validate max players per team
  const teamCounts = new Map<string, number>();
  for (const slot of slots) {
    const [player] = await db
      .select()
      .from(schema.players)
      .where(eq(schema.players.id, slot.playerId))
      .limit(1);
    if (player?.currentTeamId) {
      const count = (teamCounts.get(player.currentTeamId) ?? 0) + 1;
      if (count > shape.maxPlayersPerTeam) {
        return c.json(
          { error: `Too many players from team ${player.currentTeamId}` },
          400,
        );
      }
      teamCounts.set(player.currentTeamId, count);
    }
  }

  // Check for existing draft lineup — update or create
  const [existing] = await db
    .select()
    .from(schema.lineups)
    .where(
      and(
        eq(schema.lineups.userId, user.id),
        eq(schema.lineups.leagueId, leagueId),
        eq(schema.lineups.matchdayId, matchdayId),
        eq(schema.lineups.status, "draft"),
      ),
    )
    .limit(1);

  const lineupId = existing?.id ?? crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  if (existing) {
    // Update existing draft
    await db
      .update(schema.lineups)
      .set({ totalSpend })
      .where(eq(schema.lineups.id, lineupId));
    // Delete old slots and re-insert
    await db
      .delete(schema.lineupSlots)
      .where(eq(schema.lineupSlots.lineupId, lineupId));
  } else {
    await db.insert(schema.lineups).values({
      id: lineupId,
      userId: user.id,
      leagueId,
      matchdayId,
      status: "draft",
      totalSpend,
    });
  }

  // Insert slots
  for (const slot of pricedSlots) {
    await db.insert(schema.lineupSlots).values({
      lineupId,
      slotId: slot.slotId,
      playerId: slot.playerId,
      priceAtLock: slot.priceAtLock,
      isCaptain: slot.isCaptain ?? false,
    });
  }

  return c.json({ lineupId, totalSpend });
});

// ── POST /api/lineups/:id/lock — lock a lineup ──────────
lineupRoutes.post("/api/lineups/:id/lock", async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: "Login required" }, 401);

  const { id } = c.req.param();

  const [lineup] = await db
    .select()
    .from(schema.lineups)
    .where(eq(schema.lineups.id, id))
    .limit(1);

  if (!lineup) return c.json({ error: "Lineup not found" }, 404);
  if (lineup.userId !== user.id) return c.json({ error: "Not your lineup" }, 403);
  if (lineup.status !== "draft") return c.json({ error: "Lineup already locked" }, 400);

  // Validate matchday is still open
  const [matchday] = await db
    .select()
    .from(schema.matchdays)
    .where(eq(schema.matchdays.id, lineup.matchdayId))
    .limit(1);

  if (!matchday || (matchday.status !== "draft" && matchday.status !== "open")) {
    return c.json({ error: "Matchday is locked or finalized" }, 400);
  }
  if (matchday.lockAt <= Math.floor(Date.now() / 1000)) {
    return c.json({ error: "Matchday has already locked" }, 400);
  }

  // Validate roster is complete (no empty slots)
  const slots = await db
    .select()
    .from(schema.lineupSlots)
    .where(eq(schema.lineupSlots.lineupId, id));

  const [league] = await db
    .select()
    .from(schema.fantasyLeagues)
    .where(eq(schema.fantasyLeagues.id, lineup.leagueId))
    .limit(1);

  const shape = registry.getRosterShape(league!.gameId);
  if (slots.length !== shape.slots.length) {
    return c.json({ error: "Lineup is incomplete" }, 400);
  }

  // Validate captain is set
  const hasCaptain = slots.some((s) => s.isCaptain);
  if (!hasCaptain) {
    return c.json({ error: "Captain must be selected" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .update(schema.lineups)
    .set({ status: "locked", lockedAt: now })
    .where(eq(schema.lineups.id, id));

  return c.json({ success: true, lockedAt: now });
});
