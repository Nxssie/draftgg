// Domain
export type {
  Game,
  League,
  Split,
  Matchday,
  Team,
  Player,
  Match,
  MatchStatus,
  PlayerMatchStats,
  ScoringRuleSet,
  ScoringRule,
  PlayerGameweekScore,
  PlayerPrice,
  ScoreAuditLog,
  User,
  FantasyLeague,
  LeagueType,
  LeagueMembership,
  Lineup,
  LineupStatus,
  LineupSlot,
  LineupGameweekScore,
  LeaderboardEntry,
  ExternalId,
  EntityType,
  ExternalSource,
  Confidence,
  MatchdayStatus,
  GameweekPhase,
  GamePlugin,
  RosterShape,
  RosterSlot,
  StatsProvider,
  RosterEntry,
  StatsCapability,
  ProviderCapabilities,
  PersonalMatch,
  PersonalMatchProvider,
  PersonalMatchup,
  PersonalMatchupParticipant,
  LiveGame,
  LiveGameParticipant,
  BannedChampion,
  RankedStanding,
  ResolveAccountInput,
  ResolvedAccount,
} from "./domain";

export { AccountNotFoundError } from "./domain";

// Registry
export { GameRegistry, registry } from "./registry";

// Scoring
export { scorePlayerMatch, scoreLineup } from "./scoring";
export { aggregateSeriesStats } from "./stats-aggregation";

// Pricing
export {
  computePrices,
  computeRelativePrices,
  defaultPricingPolicy,
  seasonAnchoredPricingPolicy,
  relativePricingPolicy,
} from "./pricing";
export type { PricingPolicy, RelativePricingPolicy } from "./pricing";

// Personal rating (ELO)
export { applyEloGame, computeEloSeries, defaultEloConfig, softResetRating } from "./elo";
export type { EloConfig, EloParticipant, EloSeedMatch, EloSeriesContext, EloSeriesEntry } from "./elo";

// Events
export type {
  DraftGGEvent,
  MatchFinalizedEvent,
  StatsIngestedEvent,
  LineupLockedEvent,
  ScoringCompletedEvent,
  LeaderboardRefreshedEvent,
} from "./events";

// Ports
export type { QueuePort, JobData, JobOptions } from "./ports/queue";
export type { StatsProviderPort } from "./ports/stats-provider";
export type { ExternalIdPort } from "./ports/external-id";
export { type KvStorePort, InMemoryKvStore } from "./ports/kv-store";
