import { describe, it, expect } from "bun:test";
import { computePrices, defaultPricingPolicy } from "../pricing";

describe("defaultPricingPolicy", () => {
  it("stays at current price for average players", () => {
    // avg of [113, 113, 113] = 113 → multiplier = 1 + (113-113)*0.003 = 1.0
    const price = defaultPricingPolicy.compute([113, 113, 113], 50);
    expect(price).toBe(50);
  });

  it("increases price for high-performing players", () => {
    // avg of [300, 300, 300] = 300 → multiplier = 1 + (300-113)*0.003 = 1.561
    const price = defaultPricingPolicy.compute([300, 300, 300], 50);
    expect(price).toBe(78);
  });

  it("decreases price for low-performing players", () => {
    // avg of [0, 0, 0] = 0 → multiplier = 1 + (0-113)*0.003 = 0.661
    const price = defaultPricingPolicy.compute([0, 0, 0], 50);
    expect(price).toBe(33);
  });

  it("respects floor price", () => {
    const price = defaultPricingPolicy.compute([0, 0, 0], 25);
    expect(price).toBeGreaterThanOrEqual(defaultPricingPolicy.floorPrice);
  });

  it("respects ceiling price", () => {
    const price = defaultPricingPolicy.compute([400, 400, 400], 95);
    expect(price).toBeLessThanOrEqual(defaultPricingPolicy.ceilingPrice);
  });

  it("returns current price when no recent scores", () => {
    const price = defaultPricingPolicy.compute([], 50);
    expect(price).toBe(50);
  });

  it("uses only the last N scores (form window)", () => {
    // formWindow is 3; old scores should not affect
    const price = defaultPricingPolicy.compute([0, 0, 0, 300, 300, 300], 50);
    // Last 3: [300, 300, 300] → avg 300 → multiplier 1.561 → 78.05 → 78
    expect(price).toBe(78);
  });
});

describe("computePrices", () => {
  it("computes prices for multiple players", () => {
    const players = [
      { playerId: "p1", currentPrice: 50, recentScores: [150, 200, 250] },
      { playerId: "p2", currentPrice: 30, recentScores: [50, 50, 50] },
      { playerId: "p3", currentPrice: 70, recentScores: [113, 113, 113] },
    ];

    const prices = computePrices(players, defaultPricingPolicy, "md-1");

    expect(prices).toHaveLength(3);
    expect(prices[0].playerId).toBe("p1");
    expect(prices[0].matchdayId).toBe("md-1");
    expect(prices[0].previousPrice).toBe(50);
    // p1: avg of [150,200,250] = 200 → multiplier 1.261 → 63.05 → 63
    expect(prices[0].price).toBe(63);
    // p2: avg of [50,50,50] = 50 → multiplier 0.811 → 24.33 → 24
    expect(prices[1].price).toBe(24);
    // p3: avg of [113,113,113] = 113 → multiplier 1.0 → 70
    expect(prices[2].price).toBe(70);
  });

  it("is deterministic", () => {
    const players = [{ playerId: "p1", currentPrice: 50, recentScores: [150, 200] }];
    const p1 = computePrices(players, defaultPricingPolicy, "md-1");
    const p2 = computePrices(players, defaultPricingPolicy, "md-1");
    expect(p1[0].price).toBe(p2[0].price);
  });
});
