import { z } from "zod";

/**
 * Zod schema for a single player's LoL match stats.
 * Fields marked optional may be absent from certain providers.
 * Missing fields are scored as 0 (not treated as errors).
 */
export const lolStatsSchema = z.object({
  kills: z.number().min(0).default(0),
  deaths: z.number().min(0).default(0),
  assists: z.number().min(0).default(0),
  cs: z.number().min(0).default(0),
  visionScore: z.number().min(0).default(0),
  goldEarned: z.number().min(0).default(0),
  damageDealtToChampions: z.number().min(0).default(0),
  damageSelfMitigated: z.number().min(0).default(0),
  healingDone: z.number().min(0).default(0),
  wardsPlaced: z.number().min(0).default(0),
  wardsKilled: z.number().min(0).default(0),
  tripleKills: z.number().min(0).default(0),
  quadraKills: z.number().min(0).default(0),
  pentaKills: z.number().min(0).default(0),
  firstBloodKill: z.number().min(0).max(1).default(0),
  firstBloodAssist: z.number().min(0).max(1).default(0),
  turretKills: z.number().min(0).default(0),
  dragonKills: z.number().min(0).default(0),
  baronKills: z.number().min(0).default(0),
  gameDuration: z.number().min(0).default(0),
  win: z.number().min(0).max(1).default(0),
});

export type LolStats = z.infer<typeof lolStatsSchema>;
