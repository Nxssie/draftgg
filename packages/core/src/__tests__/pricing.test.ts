import { describe, it, expect } from "bun:test";
import {
  computePrices,
  computeRelativePrices,
  defaultPricingPolicy,
  seasonAnchoredPricingPolicy,
  relativePricingPolicy,
} from "../pricing";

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

describe("seasonAnchoredPricingPolicy", () => {
  it("prices an average year at base price", () => {
    // season avg 113 → multiplier 1.0
    expect(seasonAnchoredPricingPolicy.compute([], 50, [113, 113, 113])).toBe(50);
  });

  it("prices a strong year above base even with no recent scores", () => {
    // season avg 200 → multiplier 1 + 87*0.003 = 1.261 → 63.05 → 63
    expect(seasonAnchoredPricingPolicy.compute([], 50, [200, 200, 200])).toBe(63);
  });

  it("blends season (0.75) and recent form (0.25)", () => {
    // season avg 200, recent avg 300 → blend 225 → multiplier 1.336 → 66.8 → 67
    expect(seasonAnchoredPricingPolicy.compute([300, 300, 300], 50, [200, 200, 200])).toBe(67);
  });

  it("falls back to recent form when there is no season data", () => {
    // recent avg 300 → multiplier 1.561 → 78.05 → 78
    expect(seasonAnchoredPricingPolicy.compute([300, 300, 300], 50)).toBe(78);
  });

  it("keeps current price only when there is no data at all", () => {
    expect(seasonAnchoredPricingPolicy.compute([], 42, [])).toBe(42);
  });

  it("ignores current price when performance data exists", () => {
    // same season average as the base-price case → 50 regardless of the 95 input
    expect(seasonAnchoredPricingPolicy.compute([], 95, [113, 113, 113])).toBe(50);
  });

  it("lets the season dominate a hot streak", () => {
    // season avg 100 over 20 gameweeks, recent avg 400 → blend 175
    // → multiplier 1.186 → 59.3 → 59
    expect(
      seasonAnchoredPricingPolicy.compute([400, 400, 400], 50, Array(20).fill(100)),
    ).toBe(59);
  });

  it("respects ceiling and floor", () => {
    expect(seasonAnchoredPricingPolicy.compute([], 50, [500])).toBe(
      seasonAnchoredPricingPolicy.ceilingPrice,
    );
    expect(seasonAnchoredPricingPolicy.compute([], 50, [-100])).toBe(
      seasonAnchoredPricingPolicy.floorPrice,
    );
  });

  it("uses only the last N scores for the recent-form component", () => {
    // recent slice is [300, 300, 300]; older zeros must not affect the result
    expect(seasonAnchoredPricingPolicy.compute([0, 0, 0, 300, 300, 300], 50)).toBe(78);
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

describe("computeRelativePrices", () => {
  it("spreads the pool across the full floor-to-ceiling range", () => {
    const players = [
      { playerId: "worst", currentPrice: 50, recentScores: [10, 10, 10], seasonScores: [10, 10, 10] },
      { playerId: "mid", currentPrice: 50, recentScores: [113, 113, 113], seasonScores: [113, 113, 113] },
      { playerId: "best", currentPrice: 50, recentScores: [400, 400, 400], seasonScores: [400, 400, 400] },
    ];

    const prices = computeRelativePrices(players, relativePricingPolicy, "md-1");
    const byId = new Map(prices.map((p) => [p.playerId, p.price]));

    expect(byId.get("worst")).toBe(relativePricingPolicy.floorPrice);
    expect(byId.get("mid")).toBe(60); // midpoint of [20,100]
    expect(byId.get("best")).toBe(relativePricingPolicy.ceilingPrice);
  });

  it("ranks a losing streak below a winning streak regardless of the absolute scale", () => {
    // Both players average well above the old v1/v2 neutral point (113), but
    // one is on a downswing and the other on an upswing — the ranking must
    // still separate them instead of clustering both near the same price.
    const players = [
      { playerId: "cooling-off", currentPrice: 50, recentScores: [150, 140, 130], seasonScores: [200, 200, 200] },
      { playerId: "on-a-tear", currentPrice: 50, recentScores: [250, 260, 270], seasonScores: [200, 200, 200] },
    ];

    const prices = computeRelativePrices(players, relativePricingPolicy, "md-1");
    const byId = new Map(prices.map((p) => [p.playerId, p.price]));

    expect(byId.get("cooling-off")).toBeLessThan(byId.get("on-a-tear")!);
  });

  it("gives brand-new players with no data the base price", () => {
    const players = [
      { playerId: "veteran", currentPrice: 50, recentScores: [300, 300, 300], seasonScores: [300, 300, 300] },
      { playerId: "rookie", currentPrice: null, recentScores: [] },
    ];

    const prices = computeRelativePrices(players, relativePricingPolicy, "md-1");
    const byId = new Map(prices.map((p) => [p.playerId, p.price]));

    expect(byId.get("rookie")).toBe(relativePricingPolicy.basePrice);
  });

  it("is deterministic", () => {
    const players = [
      { playerId: "p1", currentPrice: 50, recentScores: [150, 200] },
      { playerId: "p2", currentPrice: 50, recentScores: [50, 60] },
    ];
    const r1 = computeRelativePrices(players, relativePricingPolicy, "md-1");
    const r2 = computeRelativePrices(players, relativePricingPolicy, "md-1");
    expect(r1).toEqual(r2.map((p, i) => ({ ...p, computedAt: r1[i].computedAt })));
  });
});
