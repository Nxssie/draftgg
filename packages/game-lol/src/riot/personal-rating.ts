import type { LolPersonalStats } from "./map-match";

export interface PersonalMatchRatingInput {
  kills: number;
  deaths: number;
  assists: number;
  durationSec: number;
  role: string;
  win: boolean;
  stats: Pick<LolPersonalStats, "cs" | "visionScore" | "goldEarned" | "damageDealtToChampions" | "largestMultiKill">;
}

interface RoleBaseline {
  csPerMin: number;
  dmgPerMin: number;
  goldPerMin: number;
  visionPerMin: number;
  kda: number;
}

// Riot's teamPosition values. Rough solo-queue averages per role — there is
// no lolalytics-style population dataset (per-champion/role/patch
// percentiles) available in this repo, so per-minute stats are compared
// against these fixed baselines instead of a real percentile distribution.
const ROLE_BASELINES: Record<string, RoleBaseline> = {
  TOP: { csPerMin: 6.8, dmgPerMin: 550, goldPerMin: 380, visionPerMin: 0.9, kda: 2.6 },
  JUNGLE: { csPerMin: 5.0, dmgPerMin: 480, goldPerMin: 360, visionPerMin: 1.3, kda: 2.8 },
  MIDDLE: { csPerMin: 7.2, dmgPerMin: 620, goldPerMin: 400, visionPerMin: 0.9, kda: 2.8 },
  BOTTOM: { csPerMin: 7.5, dmgPerMin: 650, goldPerMin: 410, visionPerMin: 0.8, kda: 2.9 },
  UTILITY: { csPerMin: 1.2, dmgPerMin: 250, goldPerMin: 260, visionPerMin: 2.6, kda: 3.0 },
};
const DEFAULT_BASELINE: RoleBaseline = { csPerMin: 6.0, dmgPerMin: 500, goldPerMin: 350, visionPerMin: 1.3, kda: 2.7 };

const WEIGHTS = { kda: 2.2, cs: 1.0, damage: 1.6, vision: 0.8, gold: 0.6 };
const WIN_BONUS = 1.0;
const BASELINE_SCORE = 5;
const MULTIKILL_BONUS_PER_STEP = 0.3;
const MULTIKILL_BONUS_CAP = 1.2;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** How far `actual` is from `target`, as a fraction capped to [-1, +1.5]. */
function ratioDelta(actual: number, target: number): number {
  return clamp(actual / Math.max(1, target) - 1, -1, 1.5);
}

/**
 * Heuristic 0-10 performance rating (two decimals) for one personal
 * (solo queue) match: KDA, CS/min, damage/min, vision/min and gold/min
 * measured against role baselines, plus a win/loss bonus and a small bonus
 * for big multikills. Transparent and self-contained, not a replica of any
 * third-party rating.
 */
export function computePersonalMatchRating(input: PersonalMatchRatingInput): number {
  const minutes = Math.max(1, input.durationSec / 60);
  const baseline = ROLE_BASELINES[input.role] ?? DEFAULT_BASELINE;

  const kda = (input.kills + input.assists) / Math.max(1, input.deaths);
  const csPerMin = input.stats.cs / minutes;
  const dmgPerMin = input.stats.damageDealtToChampions / minutes;
  const goldPerMin = input.stats.goldEarned / minutes;
  const visionPerMin = input.stats.visionScore / minutes;

  let score =
    BASELINE_SCORE +
    WEIGHTS.kda * ratioDelta(kda, baseline.kda) +
    WEIGHTS.cs * ratioDelta(csPerMin, baseline.csPerMin) +
    WEIGHTS.damage * ratioDelta(dmgPerMin, baseline.dmgPerMin) +
    WEIGHTS.vision * ratioDelta(visionPerMin, baseline.visionPerMin) +
    WEIGHTS.gold * ratioDelta(goldPerMin, baseline.goldPerMin) +
    (input.win ? WIN_BONUS : -WIN_BONUS);

  if (input.stats.largestMultiKill >= 2) {
    score += clamp((input.stats.largestMultiKill - 1) * MULTIKILL_BONUS_PER_STEP, 0, MULTIKILL_BONUS_CAP);
  }

  return Math.round(clamp(score, 0, 10) * 100) / 100;
}
