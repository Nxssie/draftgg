import type { StatsProvider, StatsCapability, RosterEntry } from "@draftgg/core";

/**
 * GridProvider — production-grade provider via GRID Esports (official Riot partnership).
 * Stub until partnership/key is acquired. Throws NotConfigured when called.
 * Once active, this replaces the unofficial providers one capability at a time.
 *
 * Ref: https://grid.gg/open-access/
 */
export class GridProvider implements StatsProvider {
  readonly providerId = "grid";
  readonly source = "grid" as const;
  readonly capabilities: StatsCapability[] = [
    "schedule",
    "rosters",
    "liveStats",
    "finalStats",
    "historical",
  ];

  private readonly configured: boolean;

  constructor() {
    this.configured = !!process.env.GRID_API_KEY;
  }

  async fetchSchedule(_splitId: string): Promise<unknown> {
    this.ensureConfigured();
    // TODO: implement GRID schedule API
    throw new Error("GRID schedule not yet implemented");
  }

  async fetchRosters(_leagueId: string): Promise<RosterEntry[]> {
    this.ensureConfigured();
    throw new Error("GRID rosters not yet implemented");
  }

  async fetchLiveStats(_matchId: string): Promise<Record<string, unknown>> {
    this.ensureConfigured();
    throw new Error("GRID live stats not yet implemented");
  }

  async fetchFinalStats(_matchId: string): Promise<Record<string, unknown>> {
    this.ensureConfigured();
    throw new Error("GRID final stats not yet implemented");
  }

  private ensureConfigured(): void {
    if (!this.configured) {
      throw new Error(
        "GRID provider not configured — set GRID_API_KEY to enable",
      );
    }
  }
}
