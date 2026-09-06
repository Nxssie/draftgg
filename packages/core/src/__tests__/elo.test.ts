import { describe, it, expect } from "bun:test";
import { applyEloGame, computeEloSeries, defaultEloConfig, type EloConfig } from "../elo";

describe("applyEloGame", () => {
  it("moves ±20 on the first game (K 40, expected 0.5)", () => {
    expect(applyEloGame(1000, true, 0)).toEqual({ ratingAfter: 1020, delta: 20, kFactor: 40 });
    expect(applyEloGame(1000, false, 0)).toEqual({ ratingAfter: 980, delta: -20, kFactor: 40 });
  });

  it("keeps K at the peak for the first 11 games", () => {
    expect(applyEloGame(1020, true, 9).kFactor).toBe(40);
    expect(applyEloGame(1020, true, 10).kFactor).toBe(40);
  });

  it("decays K after placement (game #12 → K 36.36)", () => {
    expect(applyEloGame(1020, true, 11)).toEqual({ ratingAfter: 1038.18, delta: 18.18, kFactor: 36.36 });
  });

  it("floors K at 12 (Δ ±6) once the ladder settles", () => {
    expect(applyEloGame(1100, true, 33).kFactor).toBe(12.12);
    expect(applyEloGame(1100, true, 40)).toEqual({ ratingAfter: 1106, delta: 6, kFactor: 12 });
    expect(applyEloGame(1100, false, 40)).toEqual({ ratingAfter: 1094, delta: -6, kFactor: 12 });
  });

  it("rounds the rating to two decimals", () => {
    const { ratingAfter } = applyEloGame(1000.01, true, 7);
    expect(ratingAfter).toBe(Math.round(ratingAfter * 100) / 100);
  });
});

describe("computeEloSeries", () => {
  it("starts from startRating and numbers games from 1", () => {
    const series = computeEloSeries([{ matchId: "a", playedAt: 1, win: true }]);
    expect(series).toHaveLength(1);
    expect(series[0].ratingBefore).toBe(defaultEloConfig.startRating);
    expect(series[0].gamesPlayed).toBe(1);
    expect(series[0].ratingAfter).toBe(defaultEloConfig.startRating + 20);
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
    // earliest game first despite being listed last
    expect(forward[0].matchId).toBe("c");
  });

  it("returns to its starting rating after equal wins and losses at constant K", () => {
    // With a decaying K a W→L pair nets (K(i) − K(i+1))/2 > 0, so exact
    // cancellation only holds while K is constant.
    const flat: EloConfig = { startRating: 1000, kPeak: 20, kFloor: 20, kDecayRate: 20 };
    const games = Array.from({ length: 30 }, (_, i) => ({ matchId: `m${i}`, playedAt: i, win: i % 2 === 0 }));
    const series = computeEloSeries(games, flat);
    expect(series[29].ratingAfter).toBe(1000);
  });

  it("settles at ±6 per game late in the ladder", () => {
    const series = computeEloSeries(
      Array.from({ length: 60 }, (_, i) => ({ matchId: `m${i}`, playedAt: i, win: true })),
    );
    expect(series[59].delta).toBe(6);
    expect(series[59].ratingAfter - series[58].ratingAfter).toBe(6);
  });
});
