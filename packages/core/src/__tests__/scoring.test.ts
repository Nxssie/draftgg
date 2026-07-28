import { describe, it, expect } from "bun:test";
import { scorePlayerMatch, scoreLineup } from "../scoring";

describe("scorePlayerMatch", () => {
  const rules = [
    { stat: "kills", pointsPerUnit: 2.0 },
    { stat: "deaths", pointsPerUnit: -0.5 },
    { stat: "assists", pointsPerUnit: 1.0 },
    { stat: "cs", pointsPerUnit: 0.02 },
    { stat: "tripleKills", pointsPerUnit: 3.0, cap: 3 },
    { stat: "win", pointsPerUnit: 3.0, cap: 3 },
  ];

  it("scores a typical LoL game", () => {
    const stats = {
      kills: 5,
      deaths: 2,
      assists: 10,
      cs: 250,
      tripleKills: 1,
      win: 1,
    };

    const result = scorePlayerMatch(stats, rules, 1.5, false);

    // kills: 5 * 2 = 10, deaths: 2 * -0.5 = -1, assists: 10 * 1 = 10
    // cs: 250 * 0.02 = 5, tripleKills: 1 * 3 = 3, win: 1 * 3 = 3
    // Total: 10 + (-1) + 10 + 5 + 3 + 3 = 30
    expect(result.points).toBe(30);
    expect(result.breakdown.kills).toBe(10);
    expect(result.breakdown.deaths).toBe(-1);
    expect(result.breakdown.assists).toBe(10);
  });

  it("caps stats that have a cap", () => {
    const stats = { tripleKills: 5, kills: 0, deaths: 0, assists: 0, cs: 0, win: 0 };
    const result = scorePlayerMatch(stats, rules, 1.5, false);
    expect(result.breakdown.tripleKills).toBe(3); // capped at 3
  });

  it("deaths penalize the score", () => {
    const stats = { kills: 0, deaths: 10, assists: 0, cs: 0, win: 0 };
    const result = scorePlayerMatch(stats, rules, 1.5, false);
    // 10 deaths * -0.5 = -5
    expect(result.breakdown.deaths).toBe(-5);
    expect(result.points).toBe(-5);
  });

  it("applies captain multiplier", () => {
    const stats = { kills: 5, deaths: 0, assists: 0, cs: 0, win: 0 };
    const result = scorePlayerMatch(stats, rules, 1.5, true);
    expect(result.points).toBe(15); // 10 * 1.5
  });

  it("is deterministic (idempotent)", () => {
    const stats = { kills: 8, deaths: 3, assists: 12, cs: 300, win: 1 };
    const r1 = scorePlayerMatch(stats, rules, 1.5, false);
    const r2 = scorePlayerMatch(stats, rules, 1.5, false);
    expect(r1.points).toBe(r2.points);
    expect(r1.breakdown).toEqual(r2.breakdown);
  });
});

describe("scoreLineup", () => {
  it("sums slot scores with captain multiplier", () => {
    const slotScores = [
      { slotId: "top", playerId: "p1", points: 20, isCaptain: false },
      { slotId: "jungle", playerId: "p2", points: 15, isCaptain: true },
      { slotId: "mid", playerId: "p3", points: 25, isCaptain: false },
      { slotId: "adc", playerId: "p4", points: 18, isCaptain: false },
      { slotId: "support", playerId: "p5", points: 12, isCaptain: false },
    ];

    const total = scoreLineup(slotScores, 1.5);
    // 20 + (15 * 1.5) + 25 + 18 + 12 = 20 + 22.5 + 25 + 18 + 12 = 97.5
    expect(total).toBe(97.5);
  });

  it("handles all zeros", () => {
    const slotScores = [
      { slotId: "top", playerId: "p1", points: 0, isCaptain: false },
    ];
    expect(scoreLineup(slotScores, 1.5)).toBe(0);
  });
});
