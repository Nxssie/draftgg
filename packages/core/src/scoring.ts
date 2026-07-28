import type { ScoringRule, ScoringRuleSet } from "./domain";

/**
 * Score a single player's match stats against a ruleset.
 * Pure function — deterministic, no side effects, version-agnostic.
 */
export function scorePlayerMatch(
  stats: Record<string, unknown>,
  rules: ScoringRule[],
  captainMultiplier: number = 1,
  isCaptain: boolean = false,
): { points: number; breakdown: Record<string, number> } {
  const breakdown: Record<string, number> = {};
  let total = 0;

  for (const rule of rules) {
    const raw = stats[rule.stat];
    const value = typeof raw === "number" ? raw : Number(raw) || 0;
    let pts = value * rule.pointsPerUnit;
    if (rule.cap !== undefined) {
      pts = Math.min(pts, rule.cap);
    }
    breakdown[rule.stat] = Math.round(pts * 100) / 100;
    total += pts;
  }

  if (isCaptain) {
    total *= captainMultiplier;
  }

  total = Math.round(total * 100) / 100;
  return { points: total, breakdown };
}

/**
 * Score a full lineup: sum of slot scores, with captain multiplier.
 * Pure function — called once all matchday matches are finalized.
 */
export function scoreLineup(
  slotScores: Array<{ slotId: string; playerId: string; points: number; isCaptain: boolean }>,
  captainMultiplier: number,
): number {
  let total = 0;
  for (const slot of slotScores) {
    const multiplier = slot.isCaptain ? captainMultiplier : 1;
    total += slot.points * multiplier;
  }
  return Math.round(total * 100) / 100;
}
