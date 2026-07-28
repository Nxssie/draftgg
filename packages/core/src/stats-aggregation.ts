/**
 * Stats that scale with game count get averaged across a BO3/BO5 series
 * instead of summed, so a 5-game series scores comparably to a 1-game one.
 * Everything else (win, multi-kill counters, first blood) is summed — each
 * occurrence across the series still earns credit, subject to the scoring
 * rule's own cap.
 */
const PER_GAME_AVERAGE_STATS = new Set([
  "kills",
  "deaths",
  "assists",
  "cs",
  "goldEarned",
  "damageDealtToChampions",
  "damageSelfMitigated",
  "healingDone",
  "visionScore",
  "wardsPlaced",
  "wardsKilled",
  "turretKills",
  "dragonKills",
  "baronKills",
  "gameDuration",
]);

/**
 * Combine per-game stat lines into one series total. Volume stats are
 * averaged across the games provided; win is capped at 1 (series win, not
 * per-game); everything else (multi-kills, first blood) is summed.
 */
export function aggregateSeriesStats(games: Array<Record<string, number>>): Record<string, number> {
  if (games.length === 0) return {};

  const summed: Record<string, number> = {};
  for (const game of games) {
    for (const [key, value] of Object.entries(game)) {
      summed[key] = (summed[key] ?? 0) + value;
    }
  }

  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(summed)) {
    if (key === "win") {
      result[key] = Math.min(1, value);
    } else if (PER_GAME_AVERAGE_STATS.has(key)) {
      result[key] = value / games.length;
    } else {
      result[key] = value;
    }
  }
  return result;
}
