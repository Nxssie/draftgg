import { describe, expect, test } from "bun:test";
import { regionForPlatform, RIOT_PLATFORMS } from "../riot/client";
import { mapMatchup, mapPersonalMatch } from "../riot/map-match";
import type { RiotMatchDto, RiotParticipantDto, RiotTimelineDto } from "../riot/types";

describe("regionForPlatform", () => {
  test("maps platform routing to regional routing", () => {
    expect(regionForPlatform("euw1")).toBe("europe");
    expect(regionForPlatform("na1")).toBe("americas");
    expect(regionForPlatform("kr")).toBe("asia");
  });

  test("is case-insensitive", () => {
    expect(regionForPlatform("EUW1")).toBe("europe");
  });

  test("throws on unknown platform", () => {
    expect(() => regionForPlatform("xx1")).toThrow("Unknown Riot platform");
  });

  test("every exported platform has a region", () => {
    for (const platform of RIOT_PLATFORMS) {
      expect(() => regionForPlatform(platform)).not.toThrow();
    }
  });
});

const PUUID = "target-puuid";

function participant(overrides: Partial<RiotParticipantDto> = {}): RiotParticipantDto {
  return {
    participantId: 1,
    puuid: PUUID,
    riotIdGameName: "TrackedPlayer",
    riotIdTagline: "EUW",
    championId: 157,
    championName: "Yasuo",
    teamId: 100,
    teamPosition: "MIDDLE",
    individualPosition: "MIDDLE",
    win: true,
    kills: 8,
    deaths: 3,
    assists: 5,
    totalMinionsKilled: 200,
    neutralMinionsKilled: 12,
    visionScore: 18,
    goldEarned: 13456,
    totalDamageDealtToChampions: 21450,
    champLevel: 16,
    wardsPlaced: 9,
    wardsKilled: 3,
    largestMultiKill: 2,
    item0: 3031,
    item1: 3036,
    item2: 0,
    item3: 3072,
    item4: 0,
    item5: 0,
    item6: 3340,
    perks: {
      statPerks: { defense: 5002, flex: 5008, offense: 5005 },
      styles: [
        { style: 8000, selections: [{ perk: 8005 }, { perk: 9111 }, { perk: 9104 }, { perk: 8014 }] },
        { style: 8200, selections: [{ perk: 8226 }, { perk: 8237 }] },
      ],
    },
    ...overrides,
  };
}

function matchDto(overrides: Partial<RiotMatchDto["info"]> = {}): RiotMatchDto {
  return {
    metadata: { matchId: "EUW1_1234567890" },
    info: {
      gameDuration: 1745,
      gameStartTimestamp: 1_700_000_000_000,
      gameEndTimestamp: 1_700_000_000_000 + 1_745_000,
      gameVersion: "14.22.555.7777",
      queueId: 420,
      participants: [participant({ puuid: "other-puuid" }), participant()],
      ...overrides,
    },
  };
}

describe("mapPersonalMatch", () => {
  test("maps the target participant's match", () => {
    const m = mapPersonalMatch(PUUID, matchDto());

    expect(m.matchId).toBe("EUW1_1234567890");
    expect(m.puuid).toBe(PUUID);
    expect(m.playedAt).toBe(Math.floor((1_700_000_000_000 + 1_745_000) / 1000));
    expect(m.durationSec).toBe(1745);
    expect(m.patch).toBe("14.22.555.7777");
    expect(m.queueId).toBe(420);
    expect(m.championId).toBe(157);
    expect(m.championName).toBe("Yasuo");
    expect(m.role).toBe("MIDDLE");
    expect(m.win).toBe(true);
    expect(m.kills).toBe(8);
    expect(m.deaths).toBe(3);
    expect(m.assists).toBe(5);
    expect(m.stats).toMatchObject({
      cs: 212,
      champLevel: 16,
      visionScore: 18,
      goldEarned: 13456,
      damageDealtToChampions: 21450,
      wardsPlaced: 9,
      wardsKilled: 3,
      largestMultiKill: 2,
    });
  });

  test("drops empty item slots", () => {
    const m = mapPersonalMatch(PUUID, matchDto());
    expect(m.items).toEqual([3031, 3036, 3072, 3340]);
  });

  test("flattens rune selections", () => {
    const m = mapPersonalMatch(PUUID, matchDto());
    expect(m.perks).toEqual({
      statPerks: { defense: 5002, flex: 5008, offense: 5005 },
      styles: [
        { style: 8000, perks: [8005, 9111, 9104, 8014] },
        { style: 8200, perks: [8226, 8237] },
      ],
    });
  });

  test("falls back to start + duration when gameEndTimestamp is missing", () => {
    const m = mapPersonalMatch(PUUID, matchDto({ gameEndTimestamp: undefined }));
    expect(m.playedAt).toBe(Math.floor((1_700_000_000_000 + 1_745_000) / 1000));
  });

  test("flags a remake via gameEndedInEarlySurrender", () => {
    const m = mapPersonalMatch(PUUID, matchDto({ participants: [participant({ gameEndedInEarlySurrender: true })] }));
    expect(m.remade).toBe(true);
    expect(mapPersonalMatch(PUUID, matchDto()).remade).toBe(false);
  });

  test("maps the whole lobby for cross-account elo", () => {
    const m = mapPersonalMatch(PUUID, matchDto());
    expect(m.participants).toEqual([
      { puuid: "other-puuid", teamId: 100 },
      { puuid: PUUID, teamId: 100 },
    ]);
  });

  test("throws when the puuid is not a participant", () => {
    expect(() => mapPersonalMatch("missing-puuid", matchDto())).toThrow("not a participant");
  });
});

function timelineDto(events: RiotTimelineDto["info"]["frames"][number]["events"]): RiotTimelineDto {
  return { info: { frames: [{ events }] } };
}

describe("mapPersonalMatch item events", () => {
  test("extracts only the participant's purchases, in seconds and chronological", () => {
    const timeline = timelineDto([
      { type: "ITEM_PURCHASED", timestamp: 495_000, participantId: 2, itemId: 9999 },
      { type: "ITEM_PURCHASED", timestamp: 250_000, participantId: 1, itemId: 1055 },
      { type: "CHAMPION_KILL", timestamp: 260_000, participantId: 1 },
      { type: "ITEM_PURCHASED", timestamp: 30_000, participantId: 1, itemId: 1036 },
    ]);
    const m = mapPersonalMatch(PUUID, matchDto(), timeline);
    expect(m.itemEvents).toEqual([
      { t: 30, itemId: 1036 },
      { t: 250, itemId: 1055 },
    ]);
  });

  test("an undone purchase never surfaces", () => {
    const timeline = timelineDto([
      { type: "ITEM_PURCHASED", timestamp: 30_000, participantId: 1, itemId: 1036 },
      { type: "ITEM_PURCHASED", timestamp: 35_000, participantId: 1, itemId: 1036 },
      { type: "ITEM_UNDO", timestamp: 40_000, participantId: 1, beforeId: 1036 },
    ]);
    const m = mapPersonalMatch(PUUID, matchDto(), timeline);
    expect(m.itemEvents).toEqual([{ t: 30, itemId: 1036 }]);
  });

  test("is empty without a timeline", () => {
    const m = mapPersonalMatch(PUUID, matchDto());
    expect(m.itemEvents).toEqual([]);
  });
});

describe("mapMatchup", () => {
  test("maps every participant, not just the tracked one", () => {
    const dto = matchDto({
      participants: [
        participant({ puuid: "other-puuid", riotIdGameName: "Enemy", teamId: 200, win: false }),
        participant(),
      ],
    });
    const matchup = mapMatchup(dto);

    expect(matchup.matchId).toBe("EUW1_1234567890");
    expect(matchup.durationSec).toBe(1745);
    expect(matchup.participants).toHaveLength(2);

    const enemy = matchup.participants.find((p) => p.puuid === "other-puuid")!;
    expect(enemy.gameName).toBe("Enemy");
    expect(enemy.teamId).toBe(200);
    expect(enemy.win).toBe(false);

    const tracked = matchup.participants.find((p) => p.puuid === PUUID)!;
    expect(tracked.teamId).toBe(100);
    expect(tracked.items).toEqual([3031, 3036, 3072, 3340]);
  });
});
