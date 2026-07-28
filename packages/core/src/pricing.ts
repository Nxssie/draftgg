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
 * Compute prices for all players given their recent scores and current prices.
 * Returns updated price records for the next matchday.
 */
export function computePrices(
  players: Array<{
    playerId: string;
    currentPrice: number;
    recentScores: number[];
  }>,
  policy: PricingPolicy = defaultPricingPolicy,
  nextMatchdayId: string,
): PlayerPrice[] {
  const now = Math.floor(Date.now() / 1000);

  return players.map((p) => {
    const newPrice = policy.compute(p.recentScores, p.currentPrice);
    return {
      playerId: p.playerId,
      matchdayId: nextMatchdayId,
      price: newPrice,
      previousPrice: p.currentPrice,
      computedAt: now,
    };
  });
}
