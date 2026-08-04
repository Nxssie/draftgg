import type { PlayerPrice } from "./domain";

/**
 * PricingPolicy — abstract player credits.
 * Phase 1: seed manual + form adjustment between matchdays.
 * Pure function, versioned — changing rules inserts a new version, never mutates history.
 */
export interface PricingPolicy {
  readonly version: number;
  readonly basePrice: number;
  readonly floorPrice: number;
  readonly ceilingPrice: number;
  readonly formWindow: number;
  compute(
    playerRecentScores: number[],
    currentPrice: number,
    seasonScores?: number[],
  ): number;
  /** Initial price for a player with no prior price, from season-long scores. */
  seedPrice(seasonScores: number[]): number;
}

/**
 * Default pricing policy: EMA-based form adjustment.
 * - New players get basePrice.
 * - Between matchdays, price adjusts toward a form metric.
 * - Clamped to [floor, ceiling].
 */
export const defaultPricingPolicy: PricingPolicy = {
  version: 1,
  basePrice: 50,
  floorPrice: 20,
  ceilingPrice: 100,
  formWindow: 3,

  compute(playerRecentScores: number[], currentPrice: number): number {
    if (playerRecentScores.length === 0) return currentPrice;

    // Simple moving average over the form window
    const window = playerRecentScores.slice(-this.formWindow);
    const avgPoints = window.reduce((a, b) => a + b, 0) / window.length;

    // Normalize against a realistic gameweek score (calibrated against real
    // LoL esports data: avg ~113 pts/gameweek, range ~25-436). A player at
    // the neutral point keeps their price; each point above/below nudges it.
    const formMultiplier = 1 + (avgPoints - 113) * 0.003;

    let newPrice = Math.round(currentPrice * formMultiplier);
    newPrice = Math.max(this.floorPrice, Math.min(this.ceilingPrice, newPrice));

    return newPrice;
  },

  seedPrice(seasonScores: number[]): number {
    if (seasonScores.length === 0) return this.basePrice;

    // Season-long average against the same neutral point as compute(),
    // so a consistently strong year starts the player above base price.
    const avgPoints = seasonScores.reduce((a, b) => a + b, 0) / seasonScores.length;
    const multiplier = 1 + (avgPoints - 113) * 0.003;

    const price = Math.round(this.basePrice * multiplier);
    return Math.max(this.floorPrice, Math.min(this.ceilingPrice, price));
  },
};

/**
 * Season-anchored pricing policy (v2): price is a pure function of performance,
 * not a random walk over the current price.
 * - Blend of season-long average (last 365 days, weight 0.75) and recent form
 *   (last formWindow gameweeks, weight 0.25), so a new split prices players by
 *   their year instead of freezing last split's value.
 * - Applied to basePrice, so recomputing from the same inputs is idempotent.
 * - currentPrice is only kept when there is no data at all.
 */
export const seasonAnchoredPricingPolicy: PricingPolicy = {
  version: 2,
  basePrice: 50,
  floorPrice: 20,
  ceilingPrice: 100,
  formWindow: 3,

  compute(
    playerRecentScores: number[],
    currentPrice: number,
    seasonScores: number[] = [],
  ): number {
    const seasonAvg =
      seasonScores.length > 0
        ? seasonScores.reduce((a, b) => a + b, 0) / seasonScores.length
        : null;
    const window = playerRecentScores.slice(-this.formWindow);
    const recentAvg =
      window.length > 0
        ? window.reduce((a, b) => a + b, 0) / window.length
        : null;

    if (seasonAvg === null && recentAvg === null) return currentPrice;

    const blendAvg =
      seasonAvg === null
        ? recentAvg!
        : recentAvg === null
          ? seasonAvg
          : 0.75 * seasonAvg + 0.25 * recentAvg;

    // Same neutral point as v1 (avg ~113 pts/gameweek in real LoL data).
    const multiplier = 1 + (blendAvg - 113) * 0.003;
    const price = Math.round(this.basePrice * multiplier);
    return Math.max(this.floorPrice, Math.min(this.ceilingPrice, price));
  },

  seedPrice: defaultPricingPolicy.seedPrice,
};

/**
 * Relative pricing policy (v3): price is the player's percentile rank within
 * the whole game's player pool, mapped linearly onto [floorPrice, ceilingPrice].
 *
 * v1/v2 anchor price to an absolute neutral score (113 pts/gameweek). That
 * constant compresses real prices into a narrow band (~37-64cr observed in
 * production) because most players' season/form averages sit close to it —
 * the floor and ceiling become practically unreachable. Ranking players
 * against each other instead of a fixed constant guarantees the worst
 * performers in the pool always land near the floor and the best always land
 * near the ceiling, regardless of where the league's absolute scoring scale
 * sits, so a full lineup always requires trading stars for value picks.
 *
 * Same season(0.75)/recent-form(0.25) blend as v2. Players with no score data
 * at all (brand-new, unranked) get basePrice and are excluded from the
 * ranking so they don't skew it.
 */
export interface RelativePricingPolicy {
  readonly version: number;
  readonly basePrice: number;
  readonly floorPrice: number;
  readonly ceilingPrice: number;
  readonly formWindow: number;
  readonly seasonWeight: number;
  readonly recentWeight: number;
}

export const relativePricingPolicy: RelativePricingPolicy = {
  version: 3,
  basePrice: 50,
  floorPrice: 20,
  ceilingPrice: 100,
  formWindow: 3,
  seasonWeight: 0.75,
  recentWeight: 0.25,
};

function blendScore(
  policy: RelativePricingPolicy,
  recentScores: number[],
  seasonScores: number[],
): number | null {
  const window = recentScores.slice(-policy.formWindow);
  const recentAvg = window.length > 0 ? window.reduce((a, b) => a + b, 0) / window.length : null;
  const seasonAvg =
    seasonScores.length > 0 ? seasonScores.reduce((a, b) => a + b, 0) / seasonScores.length : null;

  if (seasonAvg === null && recentAvg === null) return null;
  if (seasonAvg === null) return recentAvg!;
  if (recentAvg === null) return seasonAvg;
  return policy.seasonWeight * seasonAvg + policy.recentWeight * recentAvg;
}

/**
 * Compute prices by ranking every player's blended score against the rest of
 * the pool. Pure and idempotent: same inputs always rank identically.
 */
export function computeRelativePrices(
  players: Array<{
    playerId: string;
    currentPrice: number | null;
    recentScores: number[];
    seasonScores?: number[];
  }>,
  policy: RelativePricingPolicy = relativePricingPolicy,
  nextMatchdayId: string,
): PlayerPrice[] {
  const now = Math.floor(Date.now() / 1000);

  const scored = players.map((p) => ({
    playerId: p.playerId,
    score: blendScore(policy, p.recentScores, p.seasonScores ?? []),
  }));

  const ranked = scored
    .filter((p): p is { playerId: string; score: number } => p.score !== null)
    .sort((a, b) => a.score - b.score);

  const priceByPlayer = new Map<string, number>();
  ranked.forEach((p, i) => {
    const percentile = ranked.length > 1 ? i / (ranked.length - 1) : 0.5;
    const price = Math.round(policy.floorPrice + percentile * (policy.ceilingPrice - policy.floorPrice));
    priceByPlayer.set(p.playerId, price);
  });

  return players.map((p) => ({
    playerId: p.playerId,
    matchdayId: nextMatchdayId,
    price: priceByPlayer.get(p.playerId) ?? policy.basePrice,
    previousPrice: p.currentPrice,
    computedAt: now,
  }));
}

/**
 * Compute prices for all players given their recent scores and current prices.
 * Returns updated price records for the next matchday.
 */
export function computePrices(
  players: Array<{
    playerId: string;
    currentPrice: number;
    recentScores: number[];
    seasonScores?: number[];
  }>,
  policy: PricingPolicy = defaultPricingPolicy,
  nextMatchdayId: string,
): PlayerPrice[] {
  const now = Math.floor(Date.now() / 1000);

  return players.map((p) => {
    const newPrice = policy.compute(p.recentScores, p.currentPrice, p.seasonScores);
    return {
      playerId: p.playerId,
      matchdayId: nextMatchdayId,
      price: newPrice,
      previousPrice: p.currentPrice,
      computedAt: now,
    };
  });
}
