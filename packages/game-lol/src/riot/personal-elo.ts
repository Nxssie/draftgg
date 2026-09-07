/**
 * Summoner's Rift normal queues that make up the "normal" personal ELO ladder
 * (Draft Pick, Blind Pick, Quickplay). ARAM (450), Arena (1700) and URF
 * (1900) measure a different game and must not move the same rating.
 */
export const LOL_NORMAL_ELO_QUEUE_IDS = [400, 430, 490] as const;

/** Ranked Solo/Duo (match-v5 queueId 420) — the "solo" personal ELO ladder. */
export const LOL_SOLO_ELO_QUEUE_IDS = [420] as const;

/**
 * Personal ELO ladders, each an independent series over its own queue set.
 * Queue sets are disjoint, so a match belongs to at most one ladder — that is
 * what keeps the (puuid, matchId) join from personal_matches to the history
 * table unambiguous. The "solo" ladder re-derives a ranked-like rating from
 * solo queue results alone: same math, same lobbies, no Riot LP involved, so
 * it can be compared against the real standing to see if the player is
 * climbing faster or slower than their results warrant. Flex (440) is left
 * out on purpose: five-stack results say little about one player.
 */
export const LOL_ELO_LADDERS = {
  normal: { label: "Normals", queueIds: LOL_NORMAL_ELO_QUEUE_IDS },
  solo: { label: "Solo/Duo", queueIds: LOL_SOLO_ELO_QUEUE_IDS },
} as const satisfies Record<string, { label: string; queueIds: readonly number[] }>;

export type LolEloLadder = keyof typeof LOL_ELO_LADDERS;

export const LOL_ELO_LADDER_IDS = Object.keys(LOL_ELO_LADDERS) as LolEloLadder[];

/** Ladder a queue feeds, or undefined for queues outside every ladder. */
export function lolEloLadderForQueue(queueId: number): LolEloLadder | undefined {
  return LOL_ELO_LADDER_IDS.find((ladder) => (LOL_ELO_LADDERS[ladder].queueIds as readonly number[]).includes(queueId));
}

/**
 * Version of the ladder math + queue set, stamped on every personal_elo_history
 * row. v1: symmetric ELO. v2: two-layer (hidden MMR + visible LP-like rating
 * chasing it), season-scoped with soft resets. v3: opponent-aware MMR — lobbies
 * are persisted and tracked players' ratings feed the expected score (unknown
 * seats shrink to the owner's rating). Shared by every ladder in
 * LOL_ELO_LADDERS. Bump (never mutate) to re-ladder every account from zero
 * on the next sync; rows of older versions are dropped.
 */
export const LOL_ELO_VERSION = 3;

/**
 * Season key for a played-at timestamp: the UTC calendar year, aligned with
 * Riot's annual ranked season reset in early January. Separate series per
 * season — each folds from a soft reset of the player's previous final MMR.
 */
export function lolEloSeasonForTimestamp(playedAt: number): string {
  return String(new Date(playedAt * 1000).getUTCFullYear());
}

/**
 * Cosmetic tier mapping for the personal ELO, using Riot's ladder names so
 * the UI can reuse its tier colors. 1000 (the start) ≈ Silver.
 */
export const LOL_ELO_TIERS: { tier: string; minRating: number }[] = [
  { tier: "IRON", minRating: 0 },
  { tier: "BRONZE", minRating: 800 },
  { tier: "SILVER", minRating: 950 },
  { tier: "GOLD", minRating: 1100 },
  { tier: "PLATINUM", minRating: 1250 },
  { tier: "EMERALD", minRating: 1400 },
  { tier: "DIAMOND", minRating: 1550 },
  { tier: "MASTER", minRating: 1700 },
  { tier: "GRANDMASTER", minRating: 1850 },
  { tier: "CHALLENGER", minRating: 2000 },
];

export function eloTierForRating(rating: number): string {
  let tier = LOL_ELO_TIERS[0].tier;
  for (const t of LOL_ELO_TIERS) {
    if (rating >= t.minRating) tier = t.tier;
  }
  return tier;
}
