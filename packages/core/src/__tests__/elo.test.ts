import { describe, it, expect } from "bun:test";
import { applyEloGame, computeEloSeries, defaultEloConfig, softResetRating, type EloConfig } from "../elo";

describe("applyEloGame", () => {
  it("moves the rating ±16 and the mmr ±12 on the first game", () => {
    expect(applyEloGame(1000, 1000, true, 0)).toEqual({
      ratingAfter: 1016,
      delta: 16,
      kFactor: 32,
      mmrAfter: 1012,
      mmrDelta: 12,
    });
    expect(applyEloGame(1000, 1000, false, 0)).toEqual({
      ratingAfter: 984,
      delta: -16,
      kFactor: 32,
      mmrAfter: 988,
      mmrDelta: -12,
    });
  });

  it("settles the rating at ±14 (K 28) and the mmr at ±5 (K 10)", () => {
    const win = applyEloGame(1000, 1000, true, 40);
    expect(win.kFactor).toBe(28);
    expect(win.delta).toBe(14);
    expect(win.mmrDelta).toBe(5);
  });

  it("pushes up when the mmr is ahead: wins amplified, losses damped", () => {
    // mmr 100 ahead → boost 100/150 ≈ 0.667 (K settled at 28).
    expect(applyEloGame(1000, 1100, true, 40).delta).toBe(23.33);
    expect(applyEloGame(1000, 1100, false, 40).delta).toBe(-4.67);
    // Boost caps at 0.75: 300 ahead is the same as 150.
    expect(applyEloGame(1000, 1300, true, 40).delta).toBe(24.5);
    expect(applyEloGame(1000, 1300, false, 40).delta).toBe(-3.5);
  });

  it("holds down when the rating is ahead of the mmr: the reverse", () => {
    expect(applyEloGame(1100, 1000, true, 40).delta).toBe(4.67);
    expect(applyEloGame(1100, 1000, false, 40).delta).toBe(-23.33);
  });

  it("is symmetric when the layers are aligned", () => {
    expect(applyEloGame(1050, 1050, true, 40).delta).toBe(14);
    expect(applyEloGame(1050, 1050, false, 40).delta).toBe(-14);
  });

  it("rounds both layers to two decimals", () => {
    const { ratingAfter, mmrAfter } = applyEloGame(1000.01, 999.99, true, 7);
    expect(ratingAfter).toBe(Math.round(ratingAfter * 100) / 100);
    expect(mmrAfter).toBe(Math.round(mmrAfter * 100) / 100);
  });
});

describe("softResetRating", () => {
  it("starts the new season midway between start and last mmr", () => {
    expect(softResetRating(1000)).toBe(1000);
    expect(softResetRating(1240)).toBe(1120);
    expect(softResetRating(860)).toBe(930);
    expect(softResetRating(1350)).toBe(1175);
  });
});

describe("computeEloSeries", () => {
  it("chains both layers from startRating and numbers games from 1", () => {
    const series = computeEloSeries([
      { matchId: "a", playedAt: 1, win: true },
      { matchId: "b", playedAt: 2, win: false },
    ]);
    expect(series[0].ratingBefore).toBe(1000);
    expect(series[0].mmrBefore).toBe(1000);
    expect(series[1].ratingBefore).toBe(1016);
    expect(series[1].mmrBefore).toBe(1012);
    expect(series[1].gamesPlayed).toBe(2);
  });

  it("is idempotent and order-independent", () => {
    const games = [
      { matchId: "a", playedAt: 100, win: true },
      { matchId: "b", playedAt: 200, win: false },
      { matchId: "c", playedAt: 50, win: true },
    ];
    const forward = computeEloSeries(games);
    expect(computeEloSeries(games)).toEqual(forward);
    expect(computeEloSeries([games[1], games[2], games[0]])).toEqual(forward);
    expect(forward[0].matchId).toBe("c");
  });

  it("keeps the rating chasing the mmr at every skill level", () => {
    // Deterministic mixed sequences per win rate; the visible rating must
    // stay glued to the hidden mmr instead of wandering off.
    const pattern = (p: number) =>
      Array.from({ length: 300 }, (_, i) => ({ matchId: `m${i}`, playedAt: i, win: (i * 37 + 13) % 100 < p }));
    for (const p of [40, 50, 65]) {
      const series = computeEloSeries(pattern(p));
      const maxGap = Math.max(...series.map((e) => Math.abs(e.ratingAfter - e.mmrAfter)));
      expect(maxGap).toBeLessThan(100);
      const last = series.at(-1)!;
      expect(Math.abs(last.ratingAfter - last.mmrAfter)).toBeLessThan(50);
    }
  });

  it("climbs for a winning player and sinks for a losing one", () => {
    const wins = computeEloSeries(
      Array.from({ length: 200 }, (_, i) => ({ matchId: `m${i}`, playedAt: i, win: (i * 37 + 13) % 100 < 70 })),
    ).at(-1)!;
    const losses = computeEloSeries(
      Array.from({ length: 200 }, (_, i) => ({ matchId: `m${i}`, playedAt: i, win: (i * 37 + 13) % 100 < 30 })),
    ).at(-1)!;
    expect(wins.mmrAfter).toBeGreaterThan(1400);
    expect(losses.mmrAfter).toBeLessThan(700);
  });

  it("seeds a new season from softResetRating via the startRating override", () => {
    const nextSeason: EloConfig = { ...defaultEloConfig, startRating: softResetRating(1240) };
    const series = computeEloSeries([{ matchId: "a", playedAt: 1, win: false }], nextSeason);
    expect(series[0].ratingBefore).toBe(1120);
    expect(series[0].mmrBefore).toBe(1120); // placement games start aligned
  });
});
