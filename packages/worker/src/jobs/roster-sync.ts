import { db, schema } from "@draftgg/db";
import { eq, and } from "drizzle-orm";
import { registry } from "@draftgg/core";
import { nanoid } from "nanoid";

/**
 * roster.sync — pull teams and players from the game plugin's roster provider,
 * upsert into catalog. Also populates external_ids so stats-fetch can map
 * handles to internal IDs.
 * Run every 12h + 1h before each gameweek lock.
 */
export async function rosterSyncJob(): Promise<void> {
  console.log("👥 Running roster.sync...");

  let totalPlayers = 0;
  let totalTeams = 0;

  for (const plugin of registry.listPlugins()) {
    const provider = plugin.providers.find((p) => p.capabilities.includes("rosters"));
    if (!provider) continue;

    // Get all leagues for this game in the DB
    const leagues = await db
      .select()
      .from(schema.leagues)
      .where(eq(schema.leagues.gameId, plugin.gameId));

    for (const league of leagues) {
      try {
        const entries = await provider.fetchRosters(league.slug);
        const seenTeams = new Set<string>();

        for (const entry of entries) {
          if (!entry.team || !entry.player) continue;
          const role = normalizeRole(entry.role);

          // Upsert team
          if (!seenTeams.has(entry.team)) {
            seenTeams.add(entry.team);
            await upsertTeam(entry.team, plugin.gameId, league.region);
            totalTeams++;
          }

          // Resolve team ID
          const [team] = await db
            .select({ id: schema.teams.id })
            .from(schema.teams)
            .where(and(eq(schema.teams.gameId, plugin.gameId), eq(schema.teams.slug, slugify(entry.team))))
            .limit(1);

          // Upsert player
          await upsertPlayer(entry.player, plugin.gameId, role, team?.id ?? null, entry.imageUrl ?? null);
          totalPlayers++;
        }
      } catch (err) {
        console.error(`❌ roster-sync failed for league ${league.slug}:`, err);
        // Continue with other leagues — partial success is better than aborting
      }
    }
  }

  console.log(`👥 roster.sync complete: ${totalTeams} teams, ${totalPlayers} players`);
}

async function upsertTeam(name: string, gameId: string, region: string): Promise<void> {
  const slug = slugify(name);
  const acronym = name
    .split(" ")
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 5);

  await db
    .insert(schema.teams)
    .values({ id: nanoid(), gameId, slug, name, acronym, region })
    .onConflictDoUpdate({
      target: [schema.teams.gameId, schema.teams.slug],
      set: { name, region },
    });
}

async function upsertPlayer(
  handle: string,
  gameId: string,
  position: string,
  currentTeamId: string | null,
  imageUrl: string | null,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);

  // Check if player exists (by handle + game)
  const [existing] = await db
    .select({ id: schema.players.id })
    .from(schema.players)
    .where(and(eq(schema.players.gameId, gameId), eq(schema.players.handle, handle)))
    .limit(1);

  if (existing) {
    await db
      .update(schema.players)
      .set({ currentTeamId, position, ...(imageUrl ? { imageUrl } : {}) })
      .where(eq(schema.players.id, existing.id));

    // Ensure external_ids mapping exists for handle lookup
    await db
      .insert(schema.externalIds)
      .values({
        entityType: "player",
        internalId: existing.id,
        source: "lolesports",
        externalId: handle,
        confidence: "exact",
        metadata: {},
        createdAt: now,
      })
      .onConflictDoNothing();
  } else {
    const id = nanoid();
    await db.insert(schema.players).values({
      id,
      gameId,
      handle,
      firstName: null,
      lastName: null,
      position,
      currentTeamId,
      imageUrl,
    });

    await db
      .insert(schema.externalIds)
      .values({
        entityType: "player",
        internalId: id,
        source: "lolesports",
        externalId: handle,
        confidence: "exact",
        metadata: {},
        createdAt: now,
      })
      .onConflictDoNothing();
  }
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

function normalizeRole(role: string): string {
  const r = role.toLowerCase();
  if (r.includes("top")) return "top";
  if (r.includes("jun")) return "jungle";
  if (r.includes("mid")) return "mid";
  if (r.includes("bot") || r.includes("adc") || r.includes("carry")) return "adc";
  if (r.includes("sup")) return "support";
  return r || "unknown";
}
