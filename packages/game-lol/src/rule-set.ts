import type { ScoringRuleSet } from "@draftgg/core";

/**
 * Default LoL scoring ruleset — version 1.
 * Inspired by standard fantasy LoL scoring with reasonable weights.
 * Captain multiplier = 1.5x.
 */
export const lolDefaultRuleSet: Omit<ScoringRuleSet, "id" | "createdAt"> = {
  gameId: "lol",
  scope: "global",
  competitionId: null,
  version: 1,
  captainMultiplier: 1.5,
  rules: [
    // Core combat
    { stat: "kills", pointsPerUnit: 2.0 },
    { stat: "deaths", pointsPerUnit: -0.5 },
    { stat: "assists", pointsPerUnit: 1.0 },

    // Economy & farming
    { stat: "cs", pointsPerUnit: 0.02 },
    { stat: "goldEarned", pointsPerUnit: 0.001 },

    // Objectives
    { stat: "turretKills", pointsPerUnit: 1.0 },
    { stat: "dragonKills", pointsPerUnit: 2.0 },
    { stat: "baronKills", pointsPerUnit: 3.0 },

    // Vision
    { stat: "visionScore", pointsPerUnit: 0.1 },
    { stat: "wardsPlaced", pointsPerUnit: 0.2 },
    { stat: "wardsKilled", pointsPerUnit: 0.3 },

    // Damage & utility
    { stat: "damageDealtToChampions", pointsPerUnit: 0.001 },

    // Multi-kills (bonus, capped at 5 occurrences — max games in a BO5 series;
    // stats are summed across the series, so cap must scale with it, not
    // equal a single occurrence's point value).
    { stat: "tripleKills", pointsPerUnit: 3.0, cap: 15 },
    { stat: "quadraKills", pointsPerUnit: 5.0, cap: 25 },
    { stat: "pentaKills", pointsPerUnit: 10.0, cap: 50 },

    // First blood (same reasoning: up to 5 occurrences across a BO5 series)
    { stat: "firstBloodKill", pointsPerUnit: 3.0, cap: 15 },
    { stat: "firstBloodAssist", pointsPerUnit: 1.0, cap: 5 },

    // Win bonus
    { stat: "win", pointsPerUnit: 3.0, cap: 3 },
  ],
};
