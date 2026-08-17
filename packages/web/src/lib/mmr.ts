import { ladderPosition, TIER_ORDER } from "@/lib/ranked";

/**
 * MMR estimate + trend for the private "me" page. This is a simulation, not
 * Riot's real internal matchmaking rating (which is never exposed by any
 * API) — it is derived entirely from the public ladder position (tier,
 * division, LP) and recent match results, on the same 0-4000 ladder scale
 * `ladderPosition` already uses for the Ladder Evolution chart. It exists so
 * a player has a single reference number for "is my rank good, and is it
 * moving up or down" without needing to parse tier/division/LP by hand.
 */
export type StandingLike = { tier: string; rank: string; leaguePoints: number };
export type HistoryPointLike = { snapshotAt: number; tier: string; rank: string; leaguePoints: number };
export type RankedResultLike = { playedAt: number; win: boolean };

/** MMR is the ladder position as-is: each tier spans exactly 400 points. */
export function estimateMmr(standing: StandingLike): number {
  return ladderPosition(standing.tier, standing.rank, standing.leaguePoints);
}

// Rough population share per tier among ranked players, approximated from
// commonly published Riot rank-distribution snapshots. Used only to phrase
// "better than ~N% of ranked players" — an illustrative estimate, not a
// live computation from this app's own (much smaller) player base.
const TIER_POPULATION_SHARE: Record<string, number> = {
  IRON: 0.05,
  BRONZE: 0.18,
  SILVER: 0.27,
  GOLD: 0.22,
  PLATINUM: 0.14,
  EMERALD: 0.09,
  DIAMOND: 0.035,
  MASTER: 0.01,
  GRANDMASTER: 0.003,
  CHALLENGER: 0.002,
};

/** Share of ranked players estimated to sit at or below this standing, 0-100. */
export function estimatePercentile(standing: StandingLike): number {
  const tierIndex = Math.max(0, TIER_ORDER.indexOf(standing.tier.toUpperCase()));
  const below = TIER_ORDER.slice(0, tierIndex).reduce((sum, t) => sum + (TIER_POPULATION_SHARE[t] ?? 0), 0);
  const ownShare = TIER_POPULATION_SHARE[standing.tier.toUpperCase()] ?? 0;
  // Spread progress within the current tier's own share using ladder
  // position (division + LP), so climbing inside a tier still moves the
  // number instead of jumping only on promotion.
  const within = Math.min(1, ladderPosition(standing.tier, standing.rank, standing.leaguePoints) % 400 / 400);
  return Math.round(Math.min(99, (below + ownShare * within) * 100));
}

export type MmrVerdict = "excellent" | "good" | "average" | "below-average" | "needs-work";

export function mmrVerdict(percentile: number): MmrVerdict {
  if (percentile >= 97) return "excellent";
  if (percentile >= 75) return "good";
  if (percentile >= 40) return "average";
  if (percentile >= 15) return "below-average";
  return "needs-work";
}

export const MMR_VERDICT_LABEL: Record<MmrVerdict, string> = {
  excellent: "Excellent",
  good: "Good",
  average: "Average",
  "below-average": "Below average",
  "needs-work": "Needs work",
};

export type MmrTrend = {
  direction: "up" | "down" | "flat";
  deltaMmr: number;
  recentWinrate: number | null;
  recentGames: number;
};

// A recent-form window shorter than the ladder chart's — trend should react
// to the last handful of games, not the whole selected day range.
const RECENT_FORM_GAMES = 10;
// Below this many ladder points of movement, call it "flat" rather than
// reading noise (a single game's LP swing) as a trend.
const FLAT_THRESHOLD = 15;

export function computeMmrTrend(history: HistoryPointLike[], rankedMatches: RankedResultLike[]): MmrTrend {
  const recent = rankedMatches.slice(-RECENT_FORM_GAMES);
  const recentWinrate = recent.length > 0 ? (recent.filter((m) => m.win).length / recent.length) * 100 : null;

  if (history.length < 2) {
    return { direction: "flat", deltaMmr: 0, recentWinrate, recentGames: recent.length };
  }

  const first = history[0];
  const last = history[history.length - 1];
  const deltaMmr = ladderPosition(last.tier, last.rank, last.leaguePoints) - ladderPosition(first.tier, first.rank, first.leaguePoints);

  const direction = Math.abs(deltaMmr) < FLAT_THRESHOLD ? "flat" : deltaMmr > 0 ? "up" : "down";
  return { direction, deltaMmr, recentWinrate, recentGames: recent.length };
}
