import type { CSSProperties } from "react";

// Ranked tier colors — game data keyed by the Riot API's tier string, not a
// design decision. Lives here (not in @theme) because it's addressed at
// runtime by a value from the server, never referenced by a fixed class name.
export const TIER_COLORS: Record<string, string> = {
  IRON: "#9aa5ab",
  BRONZE: "#b08d57",
  SILVER: "#c0c7cc",
  GOLD: "#e3c565",
  PLATINUM: "#6fd3c9",
  EMERALD: "#5fd38a",
  DIAMOND: "#7ea6f2",
  MASTER: "#c07ef2",
  GRANDMASTER: "#f27e7e",
  CHALLENGER: "#f2e6c9",
};

// Hands a runtime tier color to CSS so the Badge `tone` variant (and any
// other color-mix recipe) can tint it without a hex-alpha string concat.
export const toneVar = (color: string) => ({ "--tone": color }) as CSSProperties;
