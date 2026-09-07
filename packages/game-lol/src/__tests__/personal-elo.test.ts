import { describe, it, expect } from "bun:test";
import {
  eloRatingForStanding,
  eloTierForRating,
  lolEloSeasonForTimestamp,
  lolEloLadderForQueue,
  LOL_ELO_LADDER_IDS,
  LOL_ELO_LADDERS,
  LOL_ELO_TIERS,
  LOL_ELO_VERSION,
  LOL_NORMAL_ELO_QUEUE_IDS,
  LOL_SOLO_ELO_QUEUE_IDS,
} from "../riot/personal-elo";

describe("LOL_NORMAL_ELO_QUEUE_IDS", () => {
  it("covers SR normals and excludes ranked/ARAM/modes", () => {
    expect([...LOL_NORMAL_ELO_QUEUE_IDS]).toEqual([400, 430, 490]);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(420);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(440);
    expect(LOL_NORMAL_ELO_QUEUE_IDS).not.toContain(450);
  });
});

describe("LOL_ELO_LADDERS", () => {
  it("has normal, solo and flex ladders with disjoint queue sets", () => {
    expect(LOL_ELO_LADDER_IDS).toEqual(["normal", "solo", "flex"]);
    expect([...LOL_SOLO_ELO_QUEUE_IDS]).toEqual([420]);
    expect([...LOL_ELO_LADDERS.flex.queueIds]).toEqual([440]);
    expect(LOL_ELO_LADDERS.normal.anchorQueue).toBeUndefined();
    expect(LOL_ELO_LADDERS.solo.anchorQueue).toBe("RANKED_SOLO_5x5");
    expect(LOL_ELO_LADDERS.flex.anchorQueue).toBe("RANKED_FLEX_SR");
    const all = LOL_ELO_LADDER_IDS.flatMap((l) => [...LOL_ELO_LADDERS[l].queueIds]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("maps a queue to exactly one ladder, or none", () => {
    expect(lolEloLadderForQueue(400)).toBe("normal");
    expect(lolEloLadderForQueue(490)).toBe("normal");
    expect(lolEloLadderForQueue(420)).toBe("solo");
    expect(lolEloLadderForQueue(440)).toBe("flex");
    expect(lolEloLadderForQueue(450)).toBeUndefined(); // ARAM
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

describe("eloRatingForStanding", () => {
  it("places divisions and LP inside the tier band", () => {
    // GOLD band is 1100..1250 (150 wide): IV 0LP at the floor, I 100LP at the ceiling.
    expect(eloRatingForStanding({ tier: "GOLD", rank: "IV", leaguePoints: 0 })).toBe(1100);
    expect(eloRatingForStanding({ tier: "GOLD", rank: "II", leaguePoints: 50 })).toBe(1194);
    expect(eloRatingForStanding({ tier: "gold", rank: "I", leaguePoints: 100 })).toBe(1250);
  });

  it("scales apex tiers by LP and never leaves the tier", () => {
    expect(eloRatingForStanding({ tier: "MASTER", rank: "I", leaguePoints: 0 })).toBe(1700);
    expect(eloRatingForStanding({ tier: "MASTER", rank: "I", leaguePoints: 250 })).toBe(1775);
    expect(eloRatingForStanding({ tier: "CHALLENGER", rank: "I", leaguePoints: 1500 })).toBe(2150);
  });

  it("round-trips through eloTierForRating and rejects unknown tiers", () => {
    for (const t of LOL_ELO_TIERS) {
      const rating = eloRatingForStanding({ tier: t.tier, rank: "III", leaguePoints: 40 })!;
      expect(eloTierForRating(rating)).toBe(t.tier);
    }
    expect(eloRatingForStanding({ tier: "UNRANKED", rank: "", leaguePoints: 0 })).toBeUndefined();
  });
});
