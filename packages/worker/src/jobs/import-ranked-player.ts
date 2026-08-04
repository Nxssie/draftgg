import { db, schema } from "@draftgg/db";
import { and, eq } from "drizzle-orm";
import { AccountNotFoundError, registry, type RankedStanding } from "@draftgg/core";
import { syncRankedStandings } from "./personal-sync";

export type ImportRankedPlayerResult = {
  created: boolean;
  userId: string;
  displayName: string;
  gameName: string;
  tagLine: string;
  platform: string;
  region: string;
  standings: RankedStanding[];
};

/**
 * import-ranked-player — put a summoner on the ranked leaderboard without
 * them ever linking an account in the app. Resolves the Riot ID, creates a
 * placeholder user + linked account when the puuid is new (the leaderboard
 * query joins through both tables, so ghosts need rows there), then snapshots
 * their league-v4 standings.
 */
export async function importRankedPlayer(input: {
  gameName: string;
  tagLine: string;
  platform: string;
}): Promise<ImportRankedPlayerResult> {
  const provider = registry.getPlugin("lol").personalProvider;
  if (!provider) {
    throw new Error("RIOT_API_KEY not set — personal provider unavailable");
  }

  let resolved;
  try {
    resolved = await provider.resolveAccount(input);
  } catch (err) {
    if (err instanceof AccountNotFoundError) throw err;
    throw new Error(
      `Riot API error resolving ${input.gameName}#${input.tagLine}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  const [existing] = await db
    .select({ userId: schema.linkedGameAccounts.userId })
    .from(schema.linkedGameAccounts)
    .where(
      and(
        eq(schema.linkedGameAccounts.gameId, "lol"),
        eq(schema.linkedGameAccounts.puuid, resolved.puuid),
      ),
    )
    .limit(1);

  const userId = existing?.userId ?? crypto.randomUUID();

  if (!existing) {
    await db.insert(schema.users).values({
      id: userId,
      // Unbound: a later Discord login can claim this user (see schema).
      discordId: null,
      username: resolved.gameName,
      displayName: resolved.gameName,
      avatarUrl: null,
    });
    await db.insert(schema.linkedGameAccounts).values({
      userId,
      gameId: "lol",
      platform: resolved.platform,
      region: resolved.region,
      gameName: resolved.gameName,
      tagLine: resolved.tagLine,
      puuid: resolved.puuid,
      // null = never synced: the next periodic personal.sync (within 15 min)
      // runs the normal 30-day match backfill, same as a freshly linked
      // account. A non-null value here would permanently limit that sync's
      // window to a few minutes after import, so the ghost never gets any
      // match history.
      lastSyncAt: null,
    });
  }

  await syncRankedStandings({
    puuid: resolved.puuid,
    gameId: "lol",
    platform: resolved.platform,
  });

  // Unbound users get the game's own profile icon as avatar (Discord is null).
  // Runs on re-imports too, so previously imported ghosts pick it up.
  const [owner] = await db
    .select({ discordId: schema.users.discordId, avatarUrl: schema.users.avatarUrl })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (owner && owner.discordId === null && owner.avatarUrl === null) {
    const iconId = await provider.fetchProfileIconId?.({
      puuid: resolved.puuid,
      platform: resolved.platform,
    });
    if (iconId) {
      try {
        const res = await fetch("https://ddragon.leagueoflegends.com/api/versions.json");
        const versions = (await res.json()) as string[];
        if (versions[0]) {
          await db
            .update(schema.users)
            .set({ avatarUrl: `https://ddragon.leagueoflegends.com/cdn/${versions[0]}/img/profileicon/${iconId}.png` })
            .where(eq(schema.users.id, userId));
        }
      } catch {
        // The icon is cosmetic — a ddragon failure must not fail the import.
      }
    }
  }

  const standings = await db
    .select({
      queueType: schema.rankedStandings.queueType,
      tier: schema.rankedStandings.tier,
      rank: schema.rankedStandings.rank,
      leaguePoints: schema.rankedStandings.leaguePoints,
      wins: schema.rankedStandings.wins,
      losses: schema.rankedStandings.losses,
    })
    .from(schema.rankedStandings)
    .where(
      and(
        eq(schema.rankedStandings.puuid, resolved.puuid),
        eq(schema.rankedStandings.gameId, "lol"),
      ),
    );

  return {
    created: !existing,
    userId,
    displayName: resolved.gameName,
    gameName: resolved.gameName,
    tagLine: resolved.tagLine,
    platform: resolved.platform,
    region: resolved.region,
    standings,
  };
}
