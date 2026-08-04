import { describe, it, expect } from "bun:test";
import { computePersonalMatchRating } from "../riot/personal-rating";

const BASE = {
  durationSec: 30 * 60,
  role: "MIDDLE",
  stats: { cs: 216, visionScore: 27, goldEarned: 12000, damageDealtToChampions: 18600, largestMultiKill: 1 },
};

describe("computePersonalMatchRating", () => {
  it("rates an average game around the 5.0 baseline", () => {
    // kda (8+6)/5=2.8 ~= MIDDLE baseline 2.8; cs/min 7.2, dmg/min 620, gold/min 400, vision/min 0.9 all at baseline
    const rating = computePersonalMatchRating({
      ...BASE,
      kills: 8,
      deaths: 5,
      assists: 6,
      win: true,
    });
    expect(rating).toBeGreaterThan(5);
    expect(rating).toBeLessThan(6.5);
  });

  it("returns a two-decimal number clamped to [0, 10]", () => {
    const rating = computePersonalMatchRating({
      ...BASE,
      kills: 20,
      deaths: 0,
      assists: 15,
      win: true,
      stats: { ...BASE.stats, largestMultiKill: 5 },
    });
    expect(rating).toBeLessThanOrEqual(10);
    expect(rating).toBe(Math.round(rating * 100) / 100);
  });

  it("scores a dominant win higher than a feeding loss", () => {
    const good = computePersonalMatchRating({
      ...BASE,
      kills: 12,
      deaths: 2,
      assists: 10,
      win: true,
    });
    const bad = computePersonalMatchRating({
      ...BASE,
      kills: 1,
      deaths: 12,
      assists: 2,
      win: false,
      stats: { cs: 90, visionScore: 8, goldEarned: 7000, damageDealtToChampions: 6000, largestMultiKill: 0 },
    });
    expect(good).toBeGreaterThan(bad);
  });

  it("never goes below 0 for a very bad loss", () => {
    const rating = computePersonalMatchRating({
      ...BASE,
      kills: 0,
      deaths: 20,
      assists: 0,
      win: false,
      stats: { cs: 20, visionScore: 2, goldEarned: 4000, damageDealtToChampions: 2000, largestMultiKill: 0 },
    });
    expect(rating).toBeGreaterThanOrEqual(0);
  });

  it("falls back to the default baseline for an unknown role", () => {
    const rating = computePersonalMatchRating({
      ...BASE,
      role: "",
      kills: 8,
      deaths: 5,
      assists: 6,
      win: true,
    });
    expect(rating).toBeGreaterThan(0);
  });

  it("is deterministic", () => {
    const input = { ...BASE, kills: 6, deaths: 4, assists: 9, win: true };
    expect(computePersonalMatchRating(input)).toBe(computePersonalMatchRating(input));
  });
});
