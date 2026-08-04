import { describe, it, expect } from "bun:test";
import { rankedSortScore } from "../riot/ranked";

describe("rankedSortScore", () => {
  it("orders tiers from Iron to Challenger", () => {
    const iron = rankedSortScore({ tier: "IRON", rank: "IV", leaguePoints: 0 });
    const bronze = rankedSortScore({ tier: "BRONZE", rank: "I", leaguePoints: 50 });
    const gold = rankedSortScore({ tier: "GOLD", rank: "IV", leaguePoints: 0 });
    const emerald = rankedSortScore({ tier: "EMERALD", rank: "I", leaguePoints: 99 });
    const diamond = rankedSortScore({ tier: "DIAMOND", rank: "I", leaguePoints: 100 });
    const master = rankedSortScore({ tier: "MASTER", rank: "I", leaguePoints: 0 });
    const challenger = rankedSortScore({ tier: "CHALLENGER", rank: "I", leaguePoints: 100 });

    expect(iron).toBeLessThan(bronze);
    expect(bronze).toBeLessThan(gold);
    expect(gold).toBeLessThan(emerald);
    expect(emerald).toBeLessThan(diamond);
    expect(diamond).toBeLessThan(master);
    expect(master).toBeLessThan(challenger);
  });

  it("orders divisions IV < III < II < I within a tier", () => {
    const iv = rankedSortScore({ tier: "GOLD", rank: "IV", leaguePoints: 99 });
    const iii = rankedSortScore({ tier: "GOLD", rank: "III", leaguePoints: 0 });
    const ii = rankedSortScore({ tier: "GOLD", rank: "II", leaguePoints: 0 });
    const i = rankedSortScore({ tier: "GOLD", rank: "I", leaguePoints: 0 });
    expect(iv).toBeLessThan(iii);
    expect(iii).toBeLessThan(ii);
    expect(ii).toBeLessThan(i);
  });

  it("breaks LP ties within a division", () => {
    const low = rankedSortScore({ tier: "PLATINUM", rank: "II", leaguePoints: 5 });
    const high = rankedSortScore({ tier: "PLATINUM", rank: "II", leaguePoints: 95 });
    expect(low).toBeLessThan(high);
  });

  it("lets apex-tier LP differentiate without crossing a tier boundary", () => {
    const challengerLow = rankedSortScore({ tier: "CHALLENGER", rank: "I", leaguePoints: 100 });
    const challengerHigh = rankedSortScore({ tier: "CHALLENGER", rank: "I", leaguePoints: 1500 });
    const masterLow = rankedSortScore({ tier: "MASTER", rank: "I", leaguePoints: 0 });
    expect(challengerLow).toBeLessThan(challengerHigh);
    expect(masterLow).toBeLessThan(challengerLow);
  });

  it("treats unknown tiers and divisions as the bottom of the ladder", () => {
    const unknownTier = rankedSortScore({ tier: "BRONZE_IRON", rank: "IV", leaguePoints: 0 });
    const iron = rankedSortScore({ tier: "IRON", rank: "IV", leaguePoints: 0 });
    const iron25 = rankedSortScore({ tier: "IRON", rank: "IV", leaguePoints: 25 });
    const unknownDivision = rankedSortScore({ tier: "GOLD", rank: "X", leaguePoints: 0 });
    const goldIv = rankedSortScore({ tier: "GOLD", rank: "IV", leaguePoints: 0 });
    const goldI = rankedSortScore({ tier: "GOLD", rank: "I", leaguePoints: 0 });
    expect(unknownTier).toBe(iron);
    expect(unknownTier).toBeLessThan(iron25);
    expect(unknownDivision).toBe(goldIv);
    expect(unknownDivision).toBeLessThan(goldI);
  });
});
