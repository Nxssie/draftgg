import type { StatsProvider, StatsCapability, RosterEntry } from "@draftgg/core";

export interface LolTournament {
  id: string;
  slug: string;
  startDate: string;
  endDate: string;
  leagueId: string;
  leagueName: string;
  leagueSlug: string;
  leagueRegion: string;
}

export interface LolScheduleTeam {
  name: string;
  code: string;
  image: string;
  slug: string;
  result: { outcome: "win" | "loss" | null; gameWins: number } | null;
}

export interface LolScheduleEvent {
  startTime: string;
  state: string;
  type: string;
  blockName: string;
  matchId: string;
  bestOf: number;
  teams: LolScheduleTeam[];
  gameIds: string[];
}

/**
 * Per-host circuit breaker. Separate hosts fail independently — a dead
 * host (feed.leagueoflegends.com, watch.lolesports.com) shouldn't block
 * calls to a healthy one (esports-api.lolesports.com), and vice versa.
 */
class HostCircuitBreaker {
  private failures = 0;
  private lastFailure = 0;
  private isOpen = false;

  constructor(private readonly label: string) {}

  throwIfOpen(): void {
    if (!this.isOpen) return;
    const elapsed = Date.now() - this.lastFailure;
    if (elapsed < 5 * 60 * 1000) {
      throw new Error(`lolesports (${this.label}) circuit breaker OPEN — provider unavailable`);
    }
    // Half-open: allow one request
    this.isOpen = false;
  }

  recordFailure(): void {
    this.failures++;
    this.lastFailure = Date.now();
    if (this.failures >= 5) {
      this.isOpen = true;
      console.warn(`⚠️ lolesports (${this.label}) circuit breaker OPENED after 5 failures`);
    }
  }

  recordSuccess(): void {
    this.failures = 0;
    this.isOpen = false;
  }
}

/**
 * LolEsportsUnofficialProvider — fetches live and final stats from the
 * unofficial lolesports API. Primary stats source in phase 1.
 *
 * ⚠️ HIGH RISK: This feed is unofficial, not stable, and may break at any time.
 * Isolated behind circuit breaker + feature flag in the worker.
 * DO NOT redistribute raw data — serve only derived scores.
 *
 * Ref: https://vickz84259.github.io/lolesports-api-docs/
 */
export class LolEsportsUnofficialProvider implements StatsProvider {
  readonly providerId = "lolesports";
  readonly source = "lolesports" as const;
  // liveStats/finalStats used feed.leagueoflegends.com and watch.lolesports.com,
  // both decommissioned by Riot — Leaguepedia's ScoreboardPlayers covers finalStats now.
  readonly capabilities: StatsCapability[] = ["schedule", "rosters"];

  private readonly baseFeedUrl = "https://feed.leagueoflegends.com";
  private readonly baseDetailsUrl = "https://watch.lolesports.com";
  private readonly esportsApiUrl = "https://esports-api.lolesports.com/persisted/gw";
  private readonly apiKey = process.env.LOLESPORTS_API_KEY ?? "0TvQnS8m-V45R6-vHgMp";
  // esports-api.lolesports.com (getLeagues/getTournaments/getSchedule/getTeams) —
  // healthy and shared across providers, so keep it separate from the dead feed hosts.
  private readonly apiBreaker = new HostCircuitBreaker("esports-api");
  // feed.leagueoflegends.com + watch.lolesports.com — decommissioned by Riot.
  private readonly feedBreaker = new HostCircuitBreaker("feed");

  async fetchLeagues(): Promise<Array<{ id: string; slug: string; name: string; region: string }>> {
    this.apiBreaker.throwIfOpen();
    const res = await fetch(`${this.esportsApiUrl}/getLeagues?hl=en-US`, {
      headers: { "x-api-key": this.apiKey },
    });
    if (!res.ok) {
      this.apiBreaker.recordFailure();
      throw new Error(`fetchLeagues failed: ${res.status}`);
    }
    const json = (await res.json()) as Record<string, unknown>;
    const raw =
      ((json?.data as Record<string, unknown>)?.leagues as Array<Record<string, unknown>>) ?? [];
    this.apiBreaker.recordSuccess();
    return raw.map((l) => ({
      id: String(l.id),
      slug: String(l.slug),
      name: String(l.name),
      region: String(l.region ?? "INTERNATIONAL"),
    }));
  }

  async fetchTournaments(leagueId: string): Promise<LolTournament[]> {
    this.apiBreaker.throwIfOpen();

    // Fetch league metadata and tournaments in parallel
    const [leagueMeta, tournamentsRes] = await Promise.all([
      this.fetchLeagues(),
      fetch(`${this.esportsApiUrl}/getTournamentsForLeague?hl=en-US&leagueId=${leagueId}`, {
        headers: { "x-api-key": this.apiKey },
      }),
    ]);

    if (!tournamentsRes.ok) {
      this.apiBreaker.recordFailure();
      throw new Error(`fetchTournaments failed: ${tournamentsRes.status}`);
    }

    const league = leagueMeta.find((l) => l.id === leagueId) ?? {
      id: leagueId,
      slug: leagueId,
      name: leagueId,
      region: "INTERNATIONAL",
    };

    const json = (await tournamentsRes.json()) as Record<string, unknown>;
    const leaguesArr =
      ((json?.data as Record<string, unknown>)?.leagues as Array<Record<string, unknown>>) ?? [];

    const results: LolTournament[] = [];
    for (const leagueEntry of leaguesArr) {
      const tournaments =
        (leagueEntry.tournaments as Array<Record<string, unknown>>) ?? [];
      for (const t of tournaments) {
        results.push({
          id: String(t.id),
          slug: String(t.slug),
          startDate: String(t.startDate ?? "2025-01-01"),
          endDate: String(t.endDate ?? "2025-12-31"),
          leagueId: league.id,
          leagueName: league.name,
          leagueSlug: league.slug,
          leagueRegion: league.region,
        });
      }
    }

    this.apiBreaker.recordSuccess();
    return results;
  }

  /**
   * Fetch the full schedule for a league (leagueId filter actually works).
   * Paginates both older and newer from the initial page to cover the full
   * current split (past matches + upcoming ones). Stops at MAX_PAGES each way.
   */
  async fetchScheduleForLeague(leagueId: string): Promise<LolScheduleEvent[]> {
    this.apiBreaker.throwIfOpen();

    const events: LolScheduleEvent[] = [];
    const seenIds = new Set<string>();
    const MAX_PAGES = 10;

    const fetchPage = async (token?: string): Promise<Record<string, unknown>> => {
      const params = new URLSearchParams({ hl: "en-US", leagueId });
      if (token) params.set("pageToken", token);
      const res = await fetch(`${this.esportsApiUrl}/getSchedule?${params}`, {
        headers: { "x-api-key": this.apiKey },
      });
      if (!res.ok) {
        this.apiBreaker.recordFailure();
        throw new Error(`fetchSchedule failed: ${res.status}`);
      }
      const json = (await res.json()) as Record<string, unknown>;
      return (
        ((json?.data as Record<string, unknown>)?.schedule as Record<string, unknown>) ?? {}
      );
    };

    const collectPage = (schedule: Record<string, unknown>): Record<string, unknown> => {
      const rawEvents = (schedule.events as Array<Record<string, unknown>>) ?? [];
      for (const ev of rawEvents) {
        if (ev.type !== "match") continue;
        const match = ev.match as Record<string, unknown> | undefined;
        if (!match) continue;
        const matchId = String(match.id);
        if (seenIds.has(matchId)) continue;
        seenIds.add(matchId);
        events.push(this.parseScheduleEvent(ev));
      }
      return (schedule.pages as Record<string, unknown>) ?? {};
    };

    const initialPages = collectPage(await fetchPage());

    // Follow older to get past matches in the current split
    let token = initialPages.older as string | undefined;
    let count = 0;
    while (token && count < MAX_PAGES) {
      const pages = collectPage(await fetchPage(token));
      token = pages.older as string | undefined;
      count++;
    }

    // Follow newer to get upcoming matches
    token = initialPages.newer as string | undefined;
    count = 0;
    while (token && count < MAX_PAGES) {
      const pages = collectPage(await fetchPage(token));
      token = pages.newer as string | undefined;
      count++;
    }

    this.apiBreaker.recordSuccess();
    return events;
  }

  // Keep for backwards compatibility — delegates to leagueId-based fetch
  async fetchScheduleForTournament(tournamentId: string): Promise<LolScheduleEvent[]> {
    // tournamentId param in the API only sets scroll position, doesn't filter.
    // Callers should use fetchScheduleForLeague instead.
    void tournamentId;
    return [];
  }

  private parseScheduleEvent(ev: Record<string, unknown>): LolScheduleEvent {
    const match = ev.match as Record<string, unknown>;

    const teams: LolScheduleTeam[] = (
      (match.teams as Array<Record<string, unknown>>) ?? []
    ).map((t) => ({
      name: String(t.name ?? ""),
      code: String(t.code ?? ""),
      image: String(t.image ?? ""),
      slug: String(t.slug ?? String(t.code ?? "").toLowerCase()),
      result: t.result
        ? {
            outcome: (t.result as Record<string, unknown>).outcome as
              | "win"
              | "loss"
              | null,
            gameWins: Number(
              (t.result as Record<string, unknown>).gameWins ?? 0,
            ),
          }
        : null,
    }));

    const rawGames = (match.games as Array<Record<string, unknown>>) ?? [];
    const gameIds = rawGames
      .filter((g) => g.id && g.state !== "unneeded")
      .map((g) => String(g.id));

    const strategy = match.strategy as Record<string, unknown> | undefined;
    const bestOf = Number(
      strategy?.count ??
        (gameIds.length > 0 ? gameIds.length * 2 - 1 : 1),
    );

    return {
      startTime: String(ev.startTime ?? ""),
      state: String(ev.state ?? "unstarted"),
      type: String(ev.type ?? "match"),
      blockName: String(ev.blockName ?? "Week 1"),
      matchId: String(match.id),
      bestOf,
      teams,
      gameIds,
    };
  }

  async fetchSchedule(_splitId: string): Promise<unknown> {
    this.feedBreaker.throwIfOpen();

    const res = await fetch(
      `${this.baseFeedUrl}/liveScoreboard.json?leagueId=98767991314006698`,
    );

    if (!res.ok) {
      this.feedBreaker.recordFailure();
      throw new Error(`lolesports schedule fetch failed: ${res.status}`);
    }

    this.feedBreaker.recordSuccess();
    return res.json();
  }

  // getTeams returns every team across every league in one call — callers
  // (roster-sync) invoke fetchRosters once per league, so cache the raw
  // response briefly rather than re-hitting a flaky endpoint N times for
  // identical data.
  private teamsCache: { teams: Array<Record<string, unknown>>; fetchedAt: number } | null = null;
  private readonly TEAMS_CACHE_TTL_MS = 60_000;

  private async fetchAllTeams(): Promise<Array<Record<string, unknown>>> {
    if (this.teamsCache && Date.now() - this.teamsCache.fetchedAt < this.TEAMS_CACHE_TTL_MS) {
      return this.teamsCache.teams;
    }

    this.apiBreaker.throwIfOpen();
    const res = await fetch(`${this.esportsApiUrl}/getTeams?hl=en-US`, {
      headers: { "x-api-key": this.apiKey },
    });
    if (!res.ok) {
      this.apiBreaker.recordFailure();
      throw new Error(`fetchRosters failed: ${res.status}`);
    }

    const json = (await res.json()) as Record<string, unknown>;
    const teams =
      ((json?.data as Record<string, unknown>)?.teams as Array<Record<string, unknown>>) ?? [];
    this.apiBreaker.recordSuccess();
    this.teamsCache = { teams, fetchedAt: Date.now() };
    return teams;
  }

  async fetchRosters(leagueId: string): Promise<RosterEntry[]> {
    const teams = await this.fetchAllTeams();

    const entries: RosterEntry[] = [];
    for (const team of teams) {
      const homeLeague = team.homeLeague as Record<string, unknown> | undefined;
      if (String(homeLeague?.name ?? "").toLowerCase() !== leagueId.toLowerCase()) continue;

      const teamName = String(team.name ?? "");
      const players = (team.players as Array<Record<string, unknown>>) ?? [];
      for (const player of players) {
        entries.push({
          team: teamName,
          player: String(player.summonerName ?? ""),
          role: String(player.role ?? ""),
          imageUrl: player.image ? String(player.image) : null,
        });
      }
    }
    return entries;
  }

  async fetchLiveStats(matchExternalId: string): Promise<Record<string, unknown>> {
    this.feedBreaker.throwIfOpen();

    const res = await fetch(
      `${this.baseFeedUrl}/window/${matchExternalId}.json`,
    );

    if (!res.ok) {
      this.feedBreaker.recordFailure();
      throw new Error(`lolesports live stats fetch failed: ${res.status}`);
    }

    const data = await res.json();
    this.feedBreaker.recordSuccess();
    return this.extractPlayerStats(data);
  }

  async fetchFinalStats(matchExternalId: string): Promise<Record<string, unknown>> {
    this.feedBreaker.throwIfOpen();

    const res = await fetch(
      `${this.baseDetailsUrl}/lol/estream/v1/global/footstats/v3/season/1/${matchExternalId}.json`,
    );

    if (!res.ok) {
      // Fallback: try the window endpoint for final data
      const fallback = await fetch(`${this.baseFeedUrl}/window/${matchExternalId}.json`);
      if (!fallback.ok) {
        this.feedBreaker.recordFailure();
        throw new Error(`lolesports final stats fetch failed: ${res.status}`);
      }
      const data = await fallback.json();
      this.feedBreaker.recordSuccess();
      return this.extractPlayerStats(data);
    }

    const data = await res.json();
    this.feedBreaker.recordSuccess();
    return this.extractPlayerStats(data);
  }

  private extractPlayerStats(data: unknown): Record<string, unknown> {
    // The lolesports feed wraps stats in frames; extract the latest frame.
    const feed = data as Record<string, unknown>;
    const frames = (feed.frames ?? []) as Array<Record<string, unknown>>;
    if (frames.length === 0) return { playerStats: [] };

    const latestFrame = frames[frames.length - 1];
    const participants = (latestFrame.participants ?? []) as Array<Record<string, unknown>>;

    // Return a structured array so stats-fetch can map handle → internal player ID.
    const playerStats = participants
      .filter((p) => p.participantId != null || p.playerGameId != null)
      .map((p) => ({
        participantId: String(p.participantId ?? p.playerGameId ?? ""),
        handle: String(p.summonerName ?? p.name ?? ""),
        stats: {
          kills: Number(p.kills ?? 0),
          deaths: Number(p.deaths ?? 0),
          assists: Number(p.assists ?? 0),
          cs: Number(p.creepScore ?? 0),
          visionScore: Number(p.visionScore ?? 0),
          goldEarned: Number(p.goldEarned ?? 0),
          damageDealtToChampions: Number(p.totalDamageDealtToChampions ?? 0),
          wardsPlaced: Number(p.wardsPlaced ?? 0),
          wardsKilled: Number(p.wardsKilled ?? 0),
          win: (p.winner as boolean) ? 1 : 0,
        },
      }));

    return { playerStats };
  }
}
