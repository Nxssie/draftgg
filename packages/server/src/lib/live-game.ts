import { db, schema } from "@draftgg/db";
import { and, desc, inArray } from "drizzle-orm";

/**
 * Last ranked match for each tracked participant of a live game, as a proxy
 * for the in-game stats Riot's public API does not expose (spectator-v5 has
 * no KDA/CS/gold). Prefers a recent game on the champion they are currently
 * playing; falls back to their most recent ranked game. Bounded to tracked
 * players — untracked participants have no personal_matches rows, so they
 * simply get no entry and the UI shows no stats rather than fabricated ones.
 */
export type LastMatchStats = {
  championId: number;
  championName: string;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  goldEarned: number;
  win: boolean;
  playedAt: number;
  queueId: number;
  durationSec: number;
  /** True when the stats come from a game on the champion they are live on. */
  onChampion: boolean;
};

export async function fetchLastMatchStats(
  puuids: string[],
  championByPuuid: Map<string, number>,
  rankedQueueIds: number[],
): Promise<Record<string, LastMatchStats>> {
  if (puuids.length === 0 || rankedQueueIds.length === 0) return {};

  const rows = await db
    .select({
      puuid: schema.personalMatches.puuid,
      championId: schema.personalMatches.championId,
      championName: schema.personalMatches.championName,
      kills: schema.personalMatches.kills,
      deaths: schema.personalMatches.deaths,
      assists: schema.personalMatches.assists,
      win: schema.personalMatches.win,
      playedAt: schema.personalMatches.playedAt,
      queueId: schema.personalMatches.queueId,
      durationSec: schema.personalMatches.durationSec,
      stats: schema.personalMatches.stats,
    })
    .from(schema.personalMatches)
    .where(
      and(
        inArray(schema.personalMatches.puuid, puuids),
        inArray(schema.personalMatches.queueId, rankedQueueIds),
      ),
    )
    .orderBy(desc(schema.personalMatches.playedAt))
    .limit(300);

  const byPuuid = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byPuuid.get(row.puuid) ?? [];
    list.push(row);
    byPuuid.set(row.puuid, list);
  }

  const result: Record<string, LastMatchStats> = {};
  for (const puuid of puuids) {
    const playerRows = byPuuid.get(puuid);
    if (!playerRows || playerRows.length === 0) continue;

    const liveChampion = championByPuuid.get(puuid);
    const onChampion =
      liveChampion !== undefined ? playerRows.find((r) => r.championId === liveChampion) : undefined;
    const pick = onChampion ?? playerRows[0];

    const cs = typeof pick.stats?.cs === "number" ? pick.stats.cs : 0;
    const goldEarned = typeof pick.stats?.goldEarned === "number" ? pick.stats.goldEarned : 0;

    result[puuid] = {
      championId: pick.championId,
      championName: pick.championName,
      kills: pick.kills,
      deaths: pick.deaths,
      assists: pick.assists,
      cs,
      goldEarned,
      win: pick.win,
      playedAt: pick.playedAt,
      queueId: pick.queueId,
      durationSec: pick.durationSec,
      onChampion: onChampion !== undefined,
    };
  }

  return result;
}
