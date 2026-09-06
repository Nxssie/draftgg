import { z } from "zod";

// ── IDs ──────────────────────────────────────────────────
export type GameId = string;
export type LeagueId = string;
export type SplitId = string;
export type MatchdayId = string;
export type TeamId = string;
export type PlayerId = string;
export type MatchId = string;
export type UserId = string;
export type FantasyLeagueId = string;
export type LineupId = string;
export type ScoringRuleSetId = string;

// ── Enums ────────────────────────────────────────────────
export type MatchStatus =
  | "upcoming"
  | "live"
  | "in_progress"
  | "final"
  | "postponed"
  | "cancelled";

export type MatchdayStatus =
  | "draft"
  | "open"
  | "locked"
  | "live"
  | "settling"
  | "finalized";

export type GameweekPhase =
  | "draft"
  | "open"
  | "locked"
  | "live"
  | "settling"
  | "finalized";

export type LineupStatus = "draft" | "locked" | "scored";

export type LeagueType = "global" | "private";

export type EntityType =
  | "game"
  | "league"
  | "split"
  | "matchday"
  | "team"
  | "player"
  | "match";

export type ExternalSource =
  | "leaguepedia"
  | "lolesports"
  | "grid"
  | "oracle_elixir"
  | "manual";

export type Confidence = "exact" | "fuzzy" | "manual";

// ── Catalog Entities ─────────────────────────────────────
export interface Game {
  id: GameId;
  slug: string;
  name: string;
  pluginPackage: string;
  createdAt: number;
}

export interface League {
  id: LeagueId;
  gameId: GameId;
  slug: string;
  name: string;
  region: string;
  tier: number;
  createdAt: number;
}

export interface Split {
  id: SplitId;
  leagueId: LeagueId;
  slug: string;
  name: string;
  year: number;
  season: "spring" | "summer" | "winter";
  createdAt: number;
}

export interface Matchday {
  id: MatchdayId;
  splitId: SplitId;
  gameweekNumber: number;
  lockAt: number;
  status: MatchdayStatus;
  startsAt: number | null;
  endsAt: number | null;
  createdAt: number;
}

export interface Team {
  id: TeamId;
  gameId: GameId;
  slug: string;
  name: string;
  acronym: string;
  region: string;
  imageUrls: Record<string, string>;
  createdAt: number;
}

export interface Player {
  id: PlayerId;
  gameId: GameId;
  handle: string;
  firstName: string | null;
  lastName: string | null;
  position: string;
  currentTeamId: TeamId | null;
  imageUrl: string | null;
  createdAt: number;
}

export interface Match {
  id: MatchId;
  matchdayId: MatchdayId;
  leagueId: LeagueId;
  bestOf: number;
  status: MatchStatus;
  team1Id: TeamId;
  team2Id: TeamId;
  winnerId: TeamId | null;
  startedAt: number | null;
  endedAt: number | null;
  payloadHash: string | null;
  createdAt: number;
}

// ── Stats ────────────────────────────────────────────────
export interface PlayerMatchStats {
  matchId: MatchId;
  playerId: PlayerId;
  stats: Record<string, unknown>;
  revision: number;
  sourceProvider: ExternalSource;
  createdAt: number;
}

// ── Scoring ──────────────────────────────────────────────
export const ScoringRuleSchema = z.object({
  stat: z.string(),
  pointsPerUnit: z.number(),
  cap: z.number().optional(),
});
export type ScoringRule = z.infer<typeof ScoringRuleSchema>;

export const CaptainMultiplierSchema = z.object({
  role: z.literal("captain"),
  multiplier: z.number(),
});
export type CaptainMultiplier = z.infer<typeof CaptainMultiplierSchema>;

export interface ScoringRuleSet {
  id: ScoringRuleSetId;
  gameId: GameId;
  scope: "global" | "competition";
  competitionId: string | null;
  version: number;
  rules: ScoringRule[];
  captainMultiplier: number;
  createdAt: number;
}

export interface PlayerGameweekScore {
  playerId: PlayerId;
  matchdayId: MatchdayId;
  points: number;
  breakdown: Record<string, number>;
  ruleSetVersion: number;
  revision: number;
  computedAt: number;
}

export interface PlayerPrice {
  playerId: PlayerId;
  matchdayId: MatchdayId;
  price: number;
  previousPrice: number | null;
  computedAt: number;
}

export interface ScoreAuditLog {
  id: string;
  playerId: PlayerId;
  matchdayId: MatchdayId;
  oldPoints: number | null;
  newPoints: number;
  reason: string;
  ruleSetVersion: number;
  createdAt: number;
}

// ── Identity ─────────────────────────────────────────────
export interface User {
  id: UserId;
  // Null until the user is bound to a Discord login (imported/tracked users).
  discordId: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: "user" | "admin";
  tokenVersion: number;
  createdAt: number;
}

// ── Fantasy / Competitions ───────────────────────────────
export interface FantasyLeague {
  id: FantasyLeagueId;
  name: string;
  type: LeagueType;
  gameId: GameId;
  joinCode: string | null;
  scoringRuleSetId: ScoringRuleSetId | null;
  createdBy: UserId;
  createdAt: number;
}

export interface LeagueMembership {
  leagueId: FantasyLeagueId;
  userId: UserId;
  role: "owner" | "member";
  joinedAt: number;
}

export interface Lineup {
  id: LineupId;
  userId: UserId;
  leagueId: FantasyLeagueId;
  matchdayId: MatchdayId;
  status: LineupStatus;
  totalSpend: number;
  lockedAt: number | null;
  createdAt: number;
}

export interface LineupSlot {
  lineupId: LineupId;
  slotId: string;
  playerId: PlayerId;
  priceAtLock: number;
  isCaptain: boolean;
}

export interface LineupGameweekScore {
  lineupId: LineupId;
  matchdayId: MatchdayId;
  totalPoints: number;
  computedAt: number;
}

export interface LeaderboardEntry {
  leagueId: FantasyLeagueId;
  userId: UserId;
  // Empty string '' = cumulative/overall; a matchday id = per-gameweek.
  matchdayId: MatchdayId | "";
  totalPoints: number;
  rank: number;
  updatedAt: number;
}

// ── External IDs ─────────────────────────────────────────
export interface ExternalId {
  entityType: EntityType;
  internalId: string;
  source: ExternalSource;
  externalId: string;
  confidence: Confidence;
  metadata: Record<string, unknown>;
  createdAt: number;
}

// ── Roster Shape ─────────────────────────────────────────
export interface RosterSlot {
  slotId: string;
  position: string;
  label: string;
}

export interface RosterShape {
  gameId: GameId;
  slots: RosterSlot[];
  budget: number;
  captainSlotRequired: boolean;
  maxPlayersPerTeam: number;
}

// ── Game Plugin ──────────────────────────────────────────
export interface RosterEntry {
  team: string;
  player: string;
  role: string;
  imageUrl?: string | null;
}

export interface StatsProvider {
  readonly providerId: string;
  readonly capabilities: StatsCapability[];
  fetchSchedule(splitId: string): Promise<unknown>;
  fetchRosters(leagueId: string): Promise<RosterEntry[]>;
  fetchLiveStats(matchId: string): Promise<Record<string, unknown>>;
  fetchFinalStats(matchId: string): Promise<Record<string, unknown>>;
}

export type StatsCapability =
  | "schedule"
  | "rosters"
  | "liveStats"
  | "finalStats"
  | "historical";

export interface ProviderCapabilities {
  schedule: string;
  rosters: string;
  liveStats: string;
  finalStats: string;
  historical: string;
}

export interface GamePlugin {
  readonly gameId: GameId;
  readonly slug: string;
  readonly name: string;
  readonly rosterShape: RosterShape;
  readonly ruleSet: Omit<ScoringRuleSet, "id" | "createdAt">;
  readonly statsSchema: z.ZodType;
  providers: StatsProvider[];
  readonly personalProvider?: PersonalMatchProvider;
  /** Queues with a ranked ladder, for the ranked leaderboard filter. */
  readonly rankedQueues?: readonly { id: string; label: string }[];
  /** Higher = better rank; used to sort the ranked leaderboard. */
  rankedSortScore?(standing: RankedStanding): number;
  /**
   * Maps a ranked queue id to the numeric queueId personal matches are
   * tagged with, so match history can be filtered to the ranked ladder
   * currently being viewed.
   */
  readonly rankedQueueMatchIds?: Readonly<Record<string, number>>;
  score(stats: Record<string, unknown>, ctx?: { isCaptain: boolean }): number;
  validateStats(data: unknown): Record<string, unknown>;
}

// ── Personal play (solo queue tracking) ─────────────────
// A user's *own* matches, as opposed to pro-play data from StatsProvider.
// One implementation per game (Riot API for LoL, Faceit for CS2, …).

/** Thrown by PersonalMatchProvider.resolveAccount when the account doesn't exist. */
export class AccountNotFoundError extends Error {
  constructor(gameName: string, tagLine: string, platform: string) {
    super(`Account not found: ${gameName}#${tagLine} (${platform})`);
    this.name = "AccountNotFoundError";
  }
}

export interface ResolveAccountInput {
  gameName: string;
  tagLine: string;
  platform: string;
}

export interface ResolvedAccount {
  puuid: string;
  gameName: string;
  tagLine: string;
  platform: string;
  /** Regional routing value derived from the platform (e.g. "europe"). */
  region: string;
}

export interface PersonalMatch {
  matchId: string;
  puuid: string;
  /** Unix seconds. */
  playedAt: number;
  durationSec: number;
  patch: string;
  queueId: number;
  championId: number;
  championName: string;
  role: string;
  win: boolean;
  /** Early surrender/remake: must not count as a ladder win or loss. */
  remade: boolean;
  kills: number;
  deaths: number;
  assists: number;
  items: number[];
  perks: Record<string, unknown>;
  /** Item purchases in chronological order; t = seconds from game start. */
  itemEvents: { t: number; itemId: number }[];
  /** Everyone in the game (allies and enemies), for cross-account ELO. */
  participants: { puuid: string; teamId: number }[];
  stats: Record<string, unknown>;
}

export interface RankedStanding {
  /** Provider queue id, e.g. "RANKED_SOLO_5x5". */
  queueType: string;
  /** Tier name as the provider reports it, e.g. "GOLD". */
  tier: string;
  /** Division "IV".."I"; apex tiers report "I". */
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
}

export interface PersonalMatchProvider {
  readonly providerId: string;
  /** Platforms this provider accepts (like StatsProvider.capabilities). */
  readonly platforms: readonly string[];
  resolveAccount(input: ResolveAccountInput): Promise<ResolvedAccount>;
  fetchMatchIds(input: { puuid: string; platform: string; since?: number }): Promise<string[]>;
  /**
   * The most recent `count` match ids only (never a full backfill window) —
   * for live read-only requests that must not pace out over dozens of
   * rate-limited calls the way an unbounded fetchMatchIds can for a
   * prolific player.
   */
  fetchRecentMatchIds?(input: { puuid: string; platform: string; count: number }): Promise<string[]>;
  fetchPersonalMatch(input: { puuid: string; platform: string; matchId: string }): Promise<PersonalMatch>;
  /**
   * Same as fetchPersonalMatch but skips the timeline fetch (itemEvents will
   * be empty) — half the Riot calls, for read-only summaries that never
   * show a purchase timeline.
   */
  fetchPersonalMatchSummary?(input: { puuid: string; platform: string; matchId: string }): Promise<PersonalMatch>;
  fetchRankedStandings(input: { puuid: string; platform: string }): Promise<RankedStanding[]>;
  /** Profile icon id (e.g. Riot summoner-v4) if the game exposes one; null otherwise. */
  fetchProfileIconId?(input: { puuid: string; platform: string }): Promise<number | null>;
  /**
   * The whole match (all participants), for the Matchup tab. Never stored —
   * fetched live only when that tab is opened, unlike fetchPersonalMatch's
   * output which is persisted per tracked account.
   */
  fetchMatchup?(input: { platform: string; matchId: string }): Promise<PersonalMatchup>;
  /**
   * The live game this player is currently in, or null when they are not in
   * one (the spectator feed's 404 is the normal "idle" state, mapped to null
   * by the provider). Optional: games without a spectator feed simply never
   * advertise this capability.
   */
  fetchLiveGame?(input: { puuid: string; platform: string }): Promise<LiveGame | null>;
}

export interface PersonalMatchupParticipant {
  puuid: string;
  gameName: string;
  tagLine: string;
  championName: string;
  /** Riot's team id: 100 (blue) or 200 (red). */
  teamId: number;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  items: number[];
}

export interface PersonalMatchup {
  matchId: string;
  durationSec: number;
  participants: PersonalMatchupParticipant[];
}

/** One player currently in a live game, from a spectator feed. */
export interface LiveGameParticipant {
  puuid: string;
  /** Riot id (gameName), as the spectator feed reports it. */
  gameName: string;
  tagLine: string;
  /** In-game display name; may differ from the Riot id. */
  summonerName: string;
  profileIconId: number | null;
  championId: number;
  /** Left empty on purpose: champion names are resolved client-side from Data Dragon (see LiveGamePanel). */
  championName: string;
  /** Riot's team id: 100 (blue) or 200 (red). */
  teamId: number;
  /** Best-effort lane/role inferred from the participant order; the feed does not provide it. */
  role: string;
  /** Summoner spell ids (summoner-v1). */
  spell1Id: number;
  spell2Id: number;
  perks?: { perkIds: number[]; perkStyle: number; perkSubStyle: number };
  isBot: boolean;
}

export interface BannedChampion {
  championId: number;
  teamId: number;
  pickTurn: number;
}

/**
 * A game in progress (spectator feed). `championName` is empty by design —
 * the feed only reports ids and the web resolves names from Data Dragon, so
 * this entity carries no io-heavy lookup. Nullable from the provider's
 * perspective: "not in a game right now" is a normal state (Riot 404), not
 * an error.
 */
export interface LiveGame {
  gameId: string;
  platformId: string;
  /** Epoch milliseconds of game start, as the feed reports it. */
  gameStartTime: number;
  /** Seconds since game start; grows as the game plays. */
  gameLengthSec: number;
  gameQueueConfigId: number;
  gameMode: string;
  mapId: number;
  participants: LiveGameParticipant[];
  bannedChampions: BannedChampion[];
  observers: { encryptionKey: string };
}
