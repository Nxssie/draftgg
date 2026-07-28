// ── Domain Events ────────────────────────────────────────
// Used for decoupling server ↔ worker via the queue.
// Every event carries enough context for the consumer to act.

export interface DraftGGEvent {
  type: string;
  timestamp: number;
}

export interface MatchFinalizedEvent extends DraftGGEvent {
  type: "match.finalized";
  matchId: string;
  matchdayId: string;
  leagueId: string;
}

export interface StatsIngestedEvent extends DraftGGEvent {
  type: "stats.ingested";
  matchId: string;
  playerId: string;
  sourceProvider: string;
  revision: number;
}

export interface LineupLockedEvent extends DraftGGEvent {
  type: "lineup.locked";
  lineupId: string;
  userId: string;
  leagueId: string;
  matchdayId: string;
}

export interface ScoringCompletedEvent extends DraftGGEvent {
  type: "scoring.completed";
  matchdayId: string;
  leagueId: string;
  playerCount: number;
}

export interface LeaderboardRefreshedEvent extends DraftGGEvent {
  type: "leaderboard.refreshed";
  leagueId: string;
  matchdayId: string | null;
}
