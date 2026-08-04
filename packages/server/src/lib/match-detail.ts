import { db, schema } from "@draftgg/db";
import { and, eq } from "drizzle-orm";
import { registry, type PersonalMatchup } from "@draftgg/core";

type ItemBuild = {
  items: number[];
  perks: Record<string, unknown>;
  itemEvents: { t: number; itemId: number }[];
};

/**
 * Matches synced before item events existed have an empty itemEvents column.
 * Backfills it live from Riot on first request and persists the result, so
 * every later view of this match's Build tab is a plain DB read. Shared by
 * the /me and public ranked player routes — the only difference between them
 * is how each resolves the (puuid, platform) pair for a given matchId.
 */
export async function ensureItemEventsBackfilled(
  gameId: string,
  puuid: string,
  platform: string,
  matchId: string,
  current: ItemBuild,
): Promise<ItemBuild> {
  if (current.itemEvents.length > 0) return current;

  const provider = registry.getPlugin(gameId).personalProvider;
  if (!provider) return current;

  try {
    const fresh = await provider.fetchPersonalMatch({ puuid, platform, matchId });
    await db
      .update(schema.personalMatches)
      .set({ items: fresh.items, perks: fresh.perks, itemEvents: fresh.itemEvents })
      .where(and(eq(schema.personalMatches.puuid, puuid), eq(schema.personalMatches.matchId, matchId)));
    return { items: fresh.items, perks: fresh.perks, itemEvents: fresh.itemEvents };
  } catch (err) {
    console.warn(`⚠️ item events backfill failed for ${matchId}:`, err);
    return current;
  }
}

/**
 * The whole matchup (all 10 participants), for the Matchup tab. Always a
 * live Riot call — never stored — so a missing personalProvider or
 * fetchMatchup capability degrades to `null` instead of throwing.
 */
export async function fetchMatchupData(
  gameId: string,
  platform: string,
  matchId: string,
): Promise<PersonalMatchup | null> {
  const provider = registry.getPlugin(gameId).personalProvider;
  if (!provider?.fetchMatchup) return null;
  return provider.fetchMatchup({ platform, matchId });
}
