/**
 * Minimal shapes of the Riot APIs we consume (account-v1, match-v5).
 * Only the fields DraftGG reads are declared — the real payloads are much larger.
 */

export interface RiotAccountDto {
  puuid: string;
  gameName: string;
  tagLine: string;
}

export interface RiotSummonerDto {
  profileIconId: number;
}

export interface RiotPerkSelectionDto {
  perk: number;
}

export interface RiotPerkStyleDto {
  style: number;
  selections: RiotPerkSelectionDto[];
}

export interface RiotParticipantDto {
  participantId: number;
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
  championId: number;
  championName: string;
  teamId: number;
  teamPosition: string;
  individualPosition: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  totalMinionsKilled: number;
  neutralMinionsKilled: number;
  visionScore: number;
  goldEarned: number;
  totalDamageDealtToChampions: number;
  champLevel: number;
  wardsPlaced: number;
  wardsKilled: number;
  largestMultiKill: number;
  item0: number;
  item1: number;
  item2: number;
  item3: number;
  item4: number;
  item5: number;
  item6: number;
  perks: {
    statPerks: { defense: number; flex: number; offense: number };
    styles: RiotPerkStyleDto[];
  };
}

export interface RiotTimelineEventDto {
  type: string;
  /** Milliseconds from game start. */
  timestamp: number;
  participantId?: number;
  itemId?: number;
  /** ITEM_UNDO: item id before the undo (> 0 when undoing a purchase). */
  beforeId?: number;
}

export interface RiotTimelineDto {
  info: {
    frames: { events: RiotTimelineEventDto[] }[];
  };
}

export interface RiotLeagueEntryDto {
  queueType: string;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
}

export interface RiotMatchDto {
  metadata: { matchId: string };
  info: {
    gameDuration: number;
    gameStartTimestamp: number;
    gameEndTimestamp?: number;
    gameVersion: string;
    queueId: number;
    participants: RiotParticipantDto[];
  };
}
