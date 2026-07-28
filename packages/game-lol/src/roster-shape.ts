import type { RosterShape } from "@draftgg/core";

/**
 * Standard LoL roster: 5 position slots + captain bonus.
 * Budget = 250 credits, calibrated against real observed data: a
 * baseline-priced full team (5x50) costs exactly 250 (no margin to spare),
 * a strong team (~290-330) needs at least one cheaper swap, and the
 * best-priced player at every position ("dream team", ~380) is well out of
 * reach — buying an entire team is possible, buying the objectively best
 * five is not, so credits still have to be managed. maxPlayersPerTeam = 5
 * (== slot count) means no artificial cap on drafting an entire team.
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
  budget: 250,
  captainSlotRequired: true,
  maxPlayersPerTeam: 5,
};
