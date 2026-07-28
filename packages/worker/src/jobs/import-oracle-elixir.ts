import { db, schema } from "@draftgg/db";
import { eq, and, ilike, isNull } from "drizzle-orm";
import { aggregateSeriesStats } from "@draftgg/core";
import type { QueuePort } from "@draftgg/core";
import { readFileSync } from "node:fs";

/**
 * import.oracle-elixir — one-off/periodic backfill of player_match_stats from
 * an Oracle's Elixir season CSV (oracleselixir.com/tools/downloads).
 *
 * Oracle's Elixir has no live API and no shared ID space with lolesports —
 * games are matched to our `matches` rows by team-name pair + date (±24h),
 * same reconciliation strategy used for the Leaguepedia fallback. Multiple
 * games under the same team pair within the window are summed (BO3/BO5).
 *
 * Run manually via POST /admin/import-oracle-elixir with a { csvPath } the
 * worker container can read (mount the download into the container, or run
 * this against a host-accessible path when invoked outside Docker).
 */

// Oracle's Elixir team names don't always line up 1:1 with ours: OE frequently
// drops spacing that we keep ("Weibo Gaming" vs "WeiboGaming", "Nongshim
// RedForce" vs "NONGSHIM RED FORCE") and, more substantially, our names
// sometimes carry a region prefix or sponsor suffix OE's dataset doesn't
// ("Beijing JDG Esports" vs "JD Gaming", "Team Liquid Alienware" vs "Team
// Liquid"). Verified against the 2026 season CSV — these are the recurring,
// confirmed mismatches (not guesses).
const TEAM_ALIASES: Record<string, string> = {
  gengesports: "geng",
  teamliquidalienware: "teamliquid",
  cloud9kia: "cloud9",
  beijingjdgesports: "jdgaming",
  shenzhenninjasinpyjamas: "ninjasinpyjamas",
  xianteamwe: "teamwe",
  suzhoulngesports: "lngesports",
  relovedeepcrossgaming: "deepcrossgaming",
};

/** Lowercase + strip all non-alphanumeric chars, then resolve known aliases. */
function normalizeTeamName(name: string): string {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return TEAM_ALIASES[key] ?? key;
}
export async function importOracleElixirStats(
  csvPath: string,
  queue: QueuePort,
  // force=true reprocesses matches that already have stats (e.g. after a
  // scoring-rule/aggregation fix), instead of only backfilling missing ones.
  force = false,
): Promise<{ gamesParsed: number; matchesMatched: number; playersImported: number }> {
  const lines = readFileSync(csvPath, "utf-8").split("\n").filter(Boolean);
  const header = lines[0].split(",");
  const col = Object.fromEntries(header.map((name, i) => [name, i])) as Record<string, number>;

  interface OeRow {
    playername: string;
    kills: number;
    deaths: number;
    assists: number;
    cs: number;
    gold: number;
    damage: number;
    vision: number;
    wardsPlaced: number;
    wardsKilled: number;
    pentaKills: number;
    win: number;
  }

  const games = new Map<string, { dateMs: number; teams: Set<string>; rows: OeRow[] }>();

  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split(",");
    const position = f[col.position];
    if (!position || position === "team") continue;

    const gameid = f[col.gameid];
    const dateMs = new Date(f[col.date].replace(" ", "T") + "Z").getTime();
    if (isNaN(dateMs)) continue;

    if (!games.has(gameid)) games.set(gameid, { dateMs, teams: new Set(), rows: [] });
    const g = games.get(gameid)!;
    g.teams.add(f[col.teamname]);
    g.rows.push({
      playername: f[col.playername],
      kills: Number(f[col.kills] || 0),
      deaths: Number(f[col.deaths] || 0),
      assists: Number(f[col.assists] || 0),
      cs: Number(f[col["total cs"]] || 0),
      gold: Number(f[col.totalgold] || 0),
      damage: Number(f[col.damagetochampions] || 0),
      vision: Number(f[col.visionscore] || 0),
      wardsPlaced: Number(f[col.wardsplaced] || 0),
      wardsKilled: Number(f[col.wardskilled] || 0),
      pentaKills: Number(f[col.pentakills] || 0),
      win: Number(f[col.result] || 0),
    });
  }

  console.log(`📄 Oracle's Elixir CSV: parsed ${games.size} games`);

  // Index games by normalized (sorted) team-name pair for lookup.
  const byTeamPair = new Map<string, Array<{ gameid: string; dateMs: number }>>();
  for (const [gameid, g] of games) {
    const teams = [...g.teams].map(normalizeTeamName).sort();
    if (teams.length !== 2) continue;
    const key = teams.join("|");
    const list = byTeamPair.get(key) ?? [];
    list.push({ gameid, dateMs: g.dateMs });
    byTeamPair.set(key, list);
  }

  const unscored = force
    ? await db
        .select({
          id: schema.matches.id,
          matchdayId: schema.matches.matchdayId,
          startedAt: schema.matches.startedAt,
          team1Id: schema.matches.team1Id,
          team2Id: schema.matches.team2Id,
        })
        .from(schema.matches)
        .where(eq(schema.matches.status, "final"))
    : await db
        .select({
          id: schema.matches.id,
          matchdayId: schema.matches.matchdayId,
          startedAt: schema.matches.startedAt,
          team1Id: schema.matches.team1Id,
          team2Id: schema.matches.team2Id,
        })
        .from(schema.matches)
        .leftJoin(schema.playerMatchStats, eq(schema.playerMatchStats.matchId, schema.matches.id))
        .where(and(eq(schema.matches.status, "final"), isNull(schema.playerMatchStats.playerId)));

  let matchesMatched = 0;
  let playersImported = 0;
  const now = Math.floor(Date.now() / 1000);
  const WINDOW_MS = 24 * 3600 * 1000;

  for (const match of unscored) {
    const [[t1], [t2]] = await Promise.all([
      db.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, match.team1Id)).limit(1),
      db.select({ name: schema.teams.name }).from(schema.teams).where(eq(schema.teams.id, match.team2Id)).limit(1),
    ]);
    if (!t1 || !t2) continue;

    const key = [normalizeTeamName(t1.name), normalizeTeamName(t2.name)].sort().join("|");
    const candidates = byTeamPair.get(key);
    if (!candidates) continue;

    const matchTimeMs = match.startedAt * 1000;
    const matchingGames = candidates.filter((c) => Math.abs(c.dateMs - matchTimeMs) <= WINDOW_MS);
    if (matchingGames.length === 0) continue;

    // Aggregate per player across all matched games (BO3/BO5 series)
    const gamesByPlayer = new Map<string, Record<string, number>[]>();
    for (const { gameid } of matchingGames) {
      for (const row of games.get(gameid)!.rows) {
        const list = gamesByPlayer.get(row.playername) ?? [];
        list.push({
          kills: row.kills,
          deaths: row.deaths,
          assists: row.assists,
          cs: row.cs,
          goldEarned: row.gold,
          damageDealtToChampions: row.damage,
          visionScore: row.vision,
          wardsPlaced: row.wardsPlaced,
          wardsKilled: row.wardsKilled,
          pentaKills: row.pentaKills,
          win: row.win,
        });
        gamesByPlayer.set(row.playername, list);
      }
    }

    let persisted = 0;
    for (const [playername, playerGames] of gamesByPlayer) {
      const stats = aggregateSeriesStats(playerGames);
      const [player] = await db
        .select({ id: schema.players.id })
        .from(schema.players)
        .where(and(eq(schema.players.gameId, "lol"), ilike(schema.players.handle, playername)))
        .limit(1);
      if (!player) continue;

      await db
        .insert(schema.playerMatchStats)
        .values({
          matchId: match.id,
          playerId: player.id,
          stats,
          revision: 1,
          sourceProvider: "oracle_elixir",
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [schema.playerMatchStats.matchId, schema.playerMatchStats.playerId],
          set: { stats, sourceProvider: "oracle_elixir" },
        });
      persisted++;
    }

    if (persisted > 0) {
      matchesMatched++;
      playersImported += persisted;
      await queue.add("scoring-compute", {
        type: "scoring.compute",
        id: `scoring-${match.id}`,
        payload: { matchId: match.id, matchdayId: match.matchdayId },
      });
    }
  }

  console.log(
    `📄 Oracle's Elixir import done: ${matchesMatched} matches matched, ${playersImported} player-match rows imported`,
  );

  return { gamesParsed: games.size, matchesMatched, playersImported };
}
