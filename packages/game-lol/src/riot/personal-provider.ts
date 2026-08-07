import {
  AccountNotFoundError,
  type LiveGame,
  type PersonalMatch,
  type PersonalMatchProvider,
  type PersonalMatchup,
  type RankedStanding,
  type ResolveAccountInput,
  type ResolvedAccount,
} from "@draftgg/core";
import { RiotApiClient, RiotApiError, regionForPlatform, RIOT_PLATFORMS } from "./client";
import { mapLiveGame, mapMatchup, mapPersonalMatch } from "./map-match";

/** Solo queue / personal match data from the official Riot API. */
export class RiotPersonalProvider implements PersonalMatchProvider {
  readonly providerId = "riot";
  readonly platforms = RIOT_PLATFORMS;
  private readonly client: RiotApiClient;

  constructor(apiKey: string) {
    this.client = new RiotApiClient(apiKey);
  }

  async resolveAccount(input: ResolveAccountInput): Promise<ResolvedAccount> {
    const region = regionForPlatform(input.platform);
    try {
      const account = await this.client.getAccountByRiotId(region, input.gameName, input.tagLine);
      return {
        puuid: account.puuid,
        gameName: account.gameName,
        tagLine: account.tagLine,
        platform: input.platform.toLowerCase(),
        region,
      };
    } catch (err) {
      if (err instanceof RiotApiError && err.status === 404) {
        throw new AccountNotFoundError(input.gameName, input.tagLine, input.platform);
      }
      throw err;
    }
  }

  fetchMatchIds(input: { puuid: string; platform: string; since?: number }): Promise<string[]> {
    return this.client.getMatchIdsByPuuid(
      regionForPlatform(input.platform),
      input.puuid,
      input.since,
    );
  }

  fetchRecentMatchIds(input: { puuid: string; platform: string; count: number }): Promise<string[]> {
    return this.client
      .getMatchIdsByPuuid(regionForPlatform(input.platform), input.puuid, undefined, input.count)
      .then((ids) => ids.slice(0, input.count));
  }

  async fetchPersonalMatch(input: {
    puuid: string;
    platform: string;
    matchId: string;
  }): Promise<PersonalMatch> {
    const region = regionForPlatform(input.platform);
    const match = await this.client.getMatch(region, input.matchId);
    // The timeline is a second call; a failure must not lose the whole match.
    const timeline = await this.client.getMatchTimeline(region, input.matchId).catch((err) => {
      console.warn(`⚠️ timeline fetch failed for ${input.matchId}:`, err);
      return undefined;
    });
    return mapPersonalMatch(input.puuid, match, timeline);
  }

  async fetchPersonalMatchSummary(input: {
    puuid: string;
    platform: string;
    matchId: string;
  }): Promise<PersonalMatch> {
    const region = regionForPlatform(input.platform);
    const match = await this.client.getMatch(region, input.matchId);
    return mapPersonalMatch(input.puuid, match);
  }

  async fetchRankedStandings(input: { puuid: string; platform: string }): Promise<RankedStanding[]> {
    const entries = await this.client.getLeagueEntriesByPuuid(input.platform, input.puuid);
    return entries.map((e) => ({
      queueType: e.queueType,
      tier: e.tier,
      rank: e.rank,
      leaguePoints: e.leaguePoints,
      wins: e.wins,
      losses: e.losses,
    }));
  }

  async fetchProfileIconId(input: { puuid: string; platform: string }): Promise<number | null> {
    try {
      const summoner = await this.client.getSummonerByPuuid(input.platform, input.puuid);
      return summoner.profileIconId;
    } catch {
      // The icon is cosmetic — a summoner-v4 failure must not break imports.
      return null;
    }
  }

  async fetchMatchup(input: { platform: string; matchId: string }): Promise<PersonalMatchup> {
    const region = regionForPlatform(input.platform);
    const match = await this.client.getMatch(region, input.matchId);
    return mapMatchup(match);
  }

  async fetchLiveGame(input: { puuid: string; platform: string }): Promise<LiveGame | null> {
    const game = await this.client.getCurrentGame(input.platform, input.puuid);
    return game ? mapLiveGame(game) : null;
  }
}
