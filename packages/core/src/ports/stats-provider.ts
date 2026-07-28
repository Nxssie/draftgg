import type { ExternalSource, StatsCapability } from "../domain";

/**
 * StatsProviderPort — unified interface for fetching esports data.
 * Implemented by game-specific providers (Leaguepedia, lolesports, GRID, etc.)
 * The worker resolves the right provider by game + capability + env config.
 */
export interface StatsProviderPort {
  readonly providerId: string;
  readonly source: ExternalSource;
  readonly capabilities: StatsCapability[];

  fetchSchedule(splitId: string): Promise<unknown>;
  fetchRosters(leagueId: string): Promise<unknown>;
  fetchLiveStats(matchExternalId: string): Promise<Record<string, unknown>>;
  fetchFinalStats(matchExternalId: string): Promise<Record<string, unknown>>;
}
