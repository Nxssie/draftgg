import type { RosterShape } from "@draftgg/core";

/**
 * Standard LoL roster: 5 position slots + captain bonus.
 * Budget = 300 credits. maxPlayersPerTeam = 5 (== slot count) means no
 * artificial cap on drafting an entire team.
 */
export const lolRosterShape: RosterShape = {
  gameId: "lol",
  slots: [
    { slotId: "top", position: "top", label: "Top Lane" },
    { slotId: "jungle", position: "jungle", label: "Jungle" },
    { slotId: "mid", position: "mid", label: "Mid Lane" },
    { slotId: "adc", position: "adc", label: "Bot Lane (ADC)" },
    { slotId: "support", position: "support", label: "Support" },
  ],
  budget: 300,
  captainSlotRequired: true,
  maxPlayersPerTeam: 5,
};
