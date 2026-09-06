import { describe, it, expect } from "bun:test";
import {
  eloTierForRating,
  lolEloSeasonForTimestamp,
  LOL_ELO_TIERS,
  LOL_ELO_VERSION,
  LOL_NORMAL_ELO_QUEUE_IDS,
} from "../riot/personal-elo";

describe("LOL_NORMAL_ELO_QUEUE_IDS", () => {
  it("covers SR normals and excludes ranked/ARAM/modes", () => {
    expect([...LOL_NORMAL_ELO_QUEUE_IDS]).toEqual([400, 430, 490]);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(420);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(440);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(450);
  });
});

describe("lolEloSeasonForTimestamp", () => {
  it("keys by UTC calendar year (Riot resets in early January)", () => {
    expect(lolEloSeasonForTimestamp(1_700_000_000)).toBe("2023"); // Nov 2023
    expect(lolEloSeasonForTimestamp(1_735_689_600)).toBe("2025"); // Jan 2025
    expect(lolEloSeasonForTimestamp(1_767_225_600)).toBe("2026"); // Jan 2026
  });

  it("version is stamped on rows and bumped on math changes", () => {
    expect(LOL_ELO_VERSION).toBeGreaterThan(1);
  });
});

describe("eloTierForRating", () => {
  it("maps tier thresholds exactly", () => {
    expect(eloTierForRating(799)).toBe("IRON");
    expect(eloTierForRating(800)).toBe("BRONZE");
    expect(eloTierForRating(950)).toBe("SILVER");
    expect(eloTierForRating(1100)).toBe("GOLD");
    expect(eloTierForRating(2000)).toBe("CHALLENGER");
  });

  it("starts everyone at SILVER (rating 1000) and never returns an empty tier", () => {
    expect(eloTierForRating(1000)).toBe("SILVER");
    for (const rating of [-50, 0, 999, 2100]) {
      expect(LOL_ELO_TIERS.map((t) => t.tier)).toContain(eloTierForRating(rating));
    }
  });

  it("is monotonic: thresholds ascend and tiers never repeat", () => {
    for (let i = 1; i < LOL_ELO_TIERS.length; i++) {
      expect(LOL_ELO_TIERS[i].minRating).toBeGreaterThan(LOL_ELO_TIERS[i - 1].minRating);
    }
    expect(new Set(LOL_ELO_TIERS.map((t) => t.tier)).size).toBe(LOL_ELO_TIERS.length);
  });
});
