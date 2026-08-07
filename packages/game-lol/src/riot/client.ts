import type {
  RiotAccountDto,
  RiotCurrentGameInfoDto,
  RiotLeagueEntryDto,
  RiotMatchDto,
  RiotSummonerDto,
  RiotTimelineDto,
} from "./types";

/** Platform routing id → regional routing id for account-v1 / match-v5. */
const PLATFORM_TO_REGION: Record<string, string> = {
  br1: "americas",
  la1: "americas",
  la2: "americas",
  na1: "americas",
  oc1: "americas",
  euw1: "europe",
  eun1: "europe",
  tr1: "europe",
  ru: "europe",
  kr: "asia",
  jp1: "asia",
};

export const RIOT_PLATFORMS = Object.keys(PLATFORM_TO_REGION);

export function regionForPlatform(platform: string): string {
  const region = PLATFORM_TO_REGION[platform.toLowerCase()];
  if (!region) throw new Error(`Unknown Riot platform: ${platform}`);
  return region;
}

export class RiotApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RiotApiError";
  }
}

/**
 * Serializes Riot API calls with a minimum spacing between requests, shared
 * across all clients in the process. Personal keys allow 100 req / 2 min
 * key-wide; 1500 ms spacing keeps one process at ~40 req/min.
 */
class RiotRateLimiter {
  private chain: Promise<void> = Promise.resolve();
  private lastCallAt = 0;

  constructor(private readonly minDelayMs: number) {}

  async acquire(): Promise<void> {
    const wait = this.chain.then(async () => {
      const waitMs = this.lastCallAt + this.minDelayMs - Date.now();
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      this.lastCallAt = Date.now();
    });
    this.chain = wait.catch(() => {});
    await wait;
  }
}

const rateLimiter = new RiotRateLimiter(1_500);

export class RiotApiClient {
  constructor(private readonly apiKey: string) {}

  getAccountByRiotId(region: string, gameName: string, tagLine: string): Promise<RiotAccountDto> {
    return this.request(
      region,
      `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
    );
  }

  /**
   * `maxCount` stops pagination once at least that many ids are collected —
   * for callers that only need the most recent N (match-v5 returns newest
   * first). Omitted, this pages through the caller's whole `since` window,
   * which for an unbounded window on a prolific player can mean dozens of
   * rate-limited calls; that's fine for a background sync job, not for a
   * live HTTP request.
   */
  async getMatchIdsByPuuid(region: string, puuid: string, since?: number, maxCount?: number): Promise<string[]> {
    // The endpoint caps at 100 ids per call — page through with `start` so a
    // backfill window with more than 100 games isn't silently truncated.
    const pageSize = 100;
    const ids: string[] = [];
    for (let start = 0; ; start += pageSize) {
      const params = new URLSearchParams({ count: String(pageSize), start: String(start) });
      if (since !== undefined) params.set("startTime", String(since));
      const page = await this.request<string[]>(
        region,
        `/lol/match/v5/matches/by-puuid/${puuid}/ids?${params}`,
      );
      ids.push(...page);
      if (page.length < pageSize) break;
      if (maxCount !== undefined && ids.length >= maxCount) break;
    }
    return ids;
  }

  getMatch(region: string, matchId: string): Promise<RiotMatchDto> {
    return this.request(region, `/lol/match/v5/matches/${matchId}`);
  }

  /** league-v4 is platform-routed (euw1.api.riotgames.com), not regional. */
  getLeagueEntriesByPuuid(platform: string, puuid: string): Promise<RiotLeagueEntryDto[]> {
    return this.request(platform.toLowerCase(), `/lol/league/v4/entries/by-puuid/${puuid}`);
  }

  /** summoner-v4 is platform-routed too — used for the profile icon. */
  getSummonerByPuuid(platform: string, puuid: string): Promise<RiotSummonerDto> {
    return this.request(platform.toLowerCase(), `/lol/summoner/v4/summoners/by-puuid/${puuid}`);
  }

  getMatchTimeline(region: string, matchId: string): Promise<RiotTimelineDto> {
    return this.request(region, `/lol/match/v5/matches/${matchId}/timeline`);
  }

  /**
   * spectator-v5 is platform-routed and takes the puuid directly (the puuid
   * *is* the encrypted summoner id), so no summoner-v4 round-trip is needed.
   * Returns null on 404 — a player not in a game is the normal idle state,
   * not an error callers should have to handle.
   */
  async getCurrentGame(platform: string, puuid: string): Promise<RiotCurrentGameInfoDto | null> {
    const host = platform.toLowerCase();
    try {
      return await this.request(
        host,
        `/lol/spectator/v5/active-games/by-summoner/${puuid}`,
      );
    } catch (err) {
      if (err instanceof RiotApiError && err.status === 404) return null;
      throw err;
    }
  }

  private async request<T>(host: string, path: string, retriesLeft = 1): Promise<T> {
    await rateLimiter.acquire();
    const res = await fetch(`https://${host}.api.riotgames.com${path}`, {
      headers: { "X-Riot-Token": this.apiKey },
    });

    if (res.status === 429 && retriesLeft > 0) {
      const retryAfterSec = Number(res.headers.get("Retry-After") ?? 10);
      await new Promise((resolve) => setTimeout(resolve, retryAfterSec * 1000));
      return this.request(host, path, retriesLeft - 1);
    }

    if (!res.ok) {
      throw new RiotApiError(res.status, `Riot API ${res.status} for ${path}`);
    }
    return (await res.json()) as T;
  }
}
