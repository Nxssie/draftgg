import type { GamePlugin, PersonalMatchProvider, StatsProvider } from "@draftgg/core";
import { scorePlayerMatch } from "@draftgg/core";
import { lolStatsSchema } from "./stats-schema";
import { lolRosterShape } from "./roster-shape";
import { lolDefaultRuleSet } from "./rule-set";
import { LeaguepediaProvider } from "./providers/leaguepedia";
import { LolEsportsUnofficialProvider } from "./providers/lolesports";
import { GridProvider } from "./providers/grid";
import { RiotPersonalProvider } from "./riot/personal-provider";
import { LOL_RANKED_QUEUES, LOL_RANKED_QUEUE_MATCH_IDS, rankedSortScore } from "./riot/ranked";

/**
 * DraftGG — League of Legends game plugin.
 * Registers providers based on env config; GRID stub until partnership.
 */
function createProviders(): StatsProvider[] {
  const providers: StatsProvider[] = [];

  // lolesports unofficial: preferred source for rosters/stats (no rate-limit
  // history, single call covers every league), behind feature flag.
  if (process.env.FF_LIVE_POLLING !== "false") {
    providers.push(new LolEsportsUnofficialProvider());
  }

  // Leaguepedia: schedule + rosters fallback when lolesports is disabled.
  providers.push(new LeaguepediaProvider());

  // GRID: when configured
  const grid = new GridProvider();
  if (process.env.FF_GRID_PROVIDER === "true") {
    providers.push(grid);
  }

  return providers;
}

/** Solo queue tracking is only available with a Riot API key configured. */
function createPersonalProvider(): PersonalMatchProvider | undefined {
  const apiKey = process.env.RIOT_API_KEY;
  if (!apiKey) {
    console.warn("⚠️ RIOT_API_KEY not set — personal match tracking disabled");
    return undefined;
  }
  return new RiotPersonalProvider(apiKey);
}

export const lolPlugin: GamePlugin = {
  gameId: "lol",
  slug: "lol",
  name: "League of Legends",
  rosterShape: lolRosterShape,
  ruleSet: lolDefaultRuleSet,
  statsSchema: lolStatsSchema,
  providers: createProviders(),
  personalProvider: createPersonalProvider(),
  rankedQueues: LOL_RANKED_QUEUES,
  rankedSortScore,
  rankedQueueMatchIds: LOL_RANKED_QUEUE_MATCH_IDS,

  score(stats: Record<string, unknown>, ctx?: { isCaptain: boolean }): number {
    const validated = this.validateStats(stats);
    const result = scorePlayerMatch(
      validated,
      this.ruleSet.rules,
      this.ruleSet.captainMultiplier,
      ctx?.isCaptain ?? false,
    );
    return result.points;
  },

  validateStats(data: unknown): Record<string, unknown> {
    const result = lolStatsSchema.safeParse(data);
    if (!result.success) {
      console.warn("⚠️ LoL stats validation failed:", result.error.message);
      // Return defaults for missing/invalid fields
      return lolStatsSchema.parse({});
    }
    return result.data as Record<string, unknown>;
  },
};
