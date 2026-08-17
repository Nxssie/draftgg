import { TIER_COLORS } from "@/lib/tiers";

/** Ranked tier order, weakest to strongest — league-v4 tier strings. */
export const TIER_ORDER = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
];

/** Division order within a tier, weakest to strongest. Apex tiers only ever report "I". */
export const DIVISION_ORDER = ["IV", "III", "II", "I"];

// Ladder scale shared by the Ladder Evolution chart and the MMR estimate.
// Raw LP is 0-100 per division, so a plain LP axis (or number) is
// meaningless on its own — map to a continuous position instead: each tier
// is 400 units, each division within it is 100 units, and LP (0-100) is the
// position within that division. A promotion therefore reads as a step
// across tier/division bands. Apex tiers (MASTER+) report division "I" with
// unbounded LP; clamp so the position stays inside the tier's own band.
export function ladderPosition(tier: string, rank: string, leaguePoints: number): number {
  const t = Math.max(0, TIER_ORDER.indexOf(tier.toUpperCase()));
  const d = Math.max(0, DIVISION_ORDER.indexOf(rank.toUpperCase()));
  return t * 400 + d * 100 + Math.min(Math.max(leaguePoints, 0), 100);
}

export const tierColor = (tier: string) => TIER_COLORS[tier.toUpperCase()] ?? "#bec5cc";
