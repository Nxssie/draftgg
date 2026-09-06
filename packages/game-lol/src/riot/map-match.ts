import { z } from "zod";
import type { LiveGame, PersonalMatch, PersonalMatchup } from "@draftgg/core";
import type { RiotCurrentGameInfoDto, RiotMatchDto, RiotTimelineDto } from "./types";

/**
 * Extra per-match stats kept in personal_matches.stats beyond the top-level
 * columns. Lenient like the pro schema: a bad payload degrades to zeros
 * instead of killing ingestion.
 */
export const lolPersonalStatsSchema = z.object({
  cs: z.number().min(0).default(0),
  champLevel: z.number().min(0).default(0),
  visionScore: z.number().min(0).default(0),
  goldEarned: z.number().min(0).default(0),
  damageDealtToChampions: z.number().min(0).default(0),
  wardsPlaced: z.number().min(0).default(0),
  wardsKilled: z.number().min(0).default(0),
  largestMultiKill: z.number().min(0).default(0),
});

export type LolPersonalStats = z.infer<typeof lolPersonalStatsSchema>;

/**
 * Extracts the participant's item purchases from the timeline, in chronological
 * order. An ITEM_UNDO reverts the latest matching purchase, so refunded items
 * never surface as bought.
 */
function mapItemEvents(participantId: number, timeline?: RiotTimelineDto): { t: number; itemId: number }[] {
  if (!timeline) return [];
  const events = timeline.info.frames
    .flatMap((f) => f.events)
    .filter((e) => e.participantId === participantId)
    .sort((a, b) => a.timestamp - b.timestamp);

  const purchases: { t: number; itemId: number }[] = [];
  for (const e of events) {
    if (e.type === "ITEM_PURCHASED" && e.itemId) {
      purchases.push({ t: Math.floor(e.timestamp / 1000), itemId: e.itemId });
    } else if (e.type === "ITEM_UNDO" && e.beforeId) {
      const idx = purchases.findLastIndex((p) => p.itemId === e.beforeId);
      if (idx >= 0) purchases.splice(idx, 1);
    }
  }
  return purchases;
}

/** Maps a match-v5 payload to the personal match of one participant. Pure. */
export function mapPersonalMatch(puuid: string, match: RiotMatchDto, timeline?: RiotTimelineDto): PersonalMatch {
  const info = match.info;
  const p = info.participants.find((participant) => participant.puuid === puuid);
  if (!p) {
    throw new Error(`puuid ${puuid} is not a participant of match ${match.metadata.matchId}`);
  }

  const parsed = lolPersonalStatsSchema.safeParse({
    cs: (p.totalMinionsKilled ?? 0) + (p.neutralMinionsKilled ?? 0),
    champLevel: p.champLevel,
    visionScore: p.visionScore,
    goldEarned: p.goldEarned,
    damageDealtToChampions: p.totalDamageDealtToChampions,
    wardsPlaced: p.wardsPlaced,
    wardsKilled: p.wardsKilled,
    largestMultiKill: p.largestMultiKill,
  });
  if (!parsed.success) {
    console.warn("⚠️ LoL personal stats validation failed:", parsed.error.message);
  }
  const stats = parsed.success ? parsed.data : lolPersonalStatsSchema.parse({});

  return {
    matchId: match.metadata.matchId,
    puuid,
    playedAt: Math.floor(
      (info.gameEndTimestamp ?? info.gameStartTimestamp + info.gameDuration * 1000) / 1000,
    ),
    durationSec: info.gameDuration,
    patch: info.gameVersion ?? "",
    queueId: info.queueId,
    championId: p.championId,
    championName: p.championName,
    role: p.teamPosition || p.individualPosition || "",
    win: p.win,
    remade: p.gameEndedInEarlySurrender ?? false,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6].filter((id) => id > 0),
    itemEvents: mapItemEvents(p.participantId, timeline),
    participants: info.participants.map((participant) => ({
      puuid: participant.puuid,
      teamId: participant.teamId,
    })),
    perks: {
      statPerks: p.perks?.statPerks ?? {},
      styles: (p.perks?.styles ?? []).map((s) => ({
        style: s.style,
        perks: s.selections.map((sel) => sel.perk),
      })),
    },
    stats,
  };
}

/**
 * Best-effort lane for live-game participants. The spectator feed reports no
 * role at all, but its participant array is consistently ordered per team as
 * Top, Jungle, Mid, Bottom, Support — so position within the team is a usable
 * (if not guaranteed) stand-in. Cosmetic: a wrong lane never blocks the view.
 */
const TEAM_ROLES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "SUPPORT"];

/**
 * Maps a spectator-v5 payload to a live game. `championName` is deliberately
 * left empty — the feed only reports ids, and the web resolves names from
 * Data Dragon (see web/src/components/LiveGamePanel.tsx) so this repo never
 * ships a champion id→name table.
 */
export function mapLiveGame(game: RiotCurrentGameInfoDto): LiveGame {
  // Role order per team is not in the feed; infer it from the participant
  // order (see TEAM_ROLES above).
  const nextRole = new Map<number, number>();
  const roleFor = (teamId: number): string => {
    const idx = nextRole.get(teamId) ?? 0;
    nextRole.set(teamId, idx + 1);
    return TEAM_ROLES[idx] ?? "";
  };

  return {
    gameId: String(game.gameId),
    platformId: game.platformId,
    gameStartTime: game.gameStartTime,
    gameLengthSec: game.gameLength,
    gameQueueConfigId: game.gameQueueConfigId,
    gameMode: game.gameMode,
    mapId: game.mapId,
    participants: game.participants.map((p) => ({
      puuid: p.puuid,
      gameName: p.riotIdGameName ?? "",
      tagLine: p.riotIdTagline ?? "",
      summonerName: p.summonerName ?? "",
      profileIconId: p.profileIconId,
      championId: p.championId,
      championName: "",
      teamId: p.teamId,
      role: roleFor(p.teamId),
      spell1Id: p.spell1Id,
      spell2Id: p.spell2Id,
      perks: p.perks ?? undefined,
      isBot: p.bot ?? false,
    })),
    bannedChampions: (game.bannedChampions ?? []).map((b) => ({
      championId: b.championId,
      teamId: b.teamId,
      pickTurn: b.pickTurn,
    })),
    observers: { encryptionKey: game.observers?.encryptionKey ?? "" },
  };
}

/**
 * Maps a match-v5 payload to a lightweight summary of all 10 participants —
 * the "whole matchup" view. Unlike mapPersonalMatch this is never stored:
 * it's fetched live from Riot only when a match's Matchup tab is opened.
 */
export function mapMatchup(match: RiotMatchDto): PersonalMatchup {
  return {
    matchId: match.metadata.matchId,
    durationSec: match.info.gameDuration,
    participants: match.info.participants.map((p) => ({
      puuid: p.puuid,
      gameName: p.riotIdGameName,
      tagLine: p.riotIdTagline,
      championName: p.championName,
      teamId: p.teamId,
      role: p.teamPosition || p.individualPosition || "",
      win: p.win,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6].filter((id) => id > 0),
    })),
  };
}
