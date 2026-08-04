import type { RankedStanding } from "@draftgg/core";

/** Queues with a ranked ladder (league-v4 queueType values). */
export const LOL_RANKED_QUEUES = [
  { id: "RANKED_SOLO_5x5", label: "Solo/Duo" },
  { id: "RANKED_FLEX_SR", label: "Flex" },
] as const;

/** league-v4 queueType → match-v5 queueId, so match history can be scoped to a ranked ladder. */
export const LOL_RANKED_QUEUE_MATCH_IDS: Record<string, number> = {
  RANKED_SOLO_5x5: 420,
  RANKED_FLEX_SR: 440,
};

const TIER_ORDER = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
];
const DIVISION_ORDER = ["IV", "III", "II", "I"];

/**
 * Higher = better. The division step (10k) leaves headroom for apex-tier LP,
 * which tops out around 2-3k. Unknown tiers/divisions sort to the bottom.
 */
export function rankedSortScore(
  standing: Pick<RankedStanding, "tier" | "rank" | "leaguePoints">,
): number {
  const tier = Math.max(0, TIER_ORDER.indexOf(standing.tier.toUpperCase()));
  const division = Math.max(0, DIVISION_ORDER.indexOf(standing.rank.toUpperCase()));
  return tier * 100_000 + division * 10_000 + standing.leaguePoints;
}
