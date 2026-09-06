/**
 * Two-layer ELO for personal ladders, mirroring how real ranked works: a
 * hidden MMR (slow, symmetric, the skill estimate) and a visible rating
 * (LP-like) that starts each season from a soft reset of the player's MMR and
 * whose per-game movement is modulated by the MMR↔rating gap — wins count
 * more than losses while the rating sits below the MMR, and the reverse above
 * it. The visible rating therefore chases the MMR and plateaus at it: the
 * climb is held, and pushing further means actually raising the MMR.
 *
 * Pure and versioned by the consumer: recomputing from zero over the same
 * game set always yields the same series, never an incremental update.
 * Season grouping is the caller's job — fold one season at a time, seeding
 * each with softResetRating of the previous season's final MMR.
 *
 * Expected score is fixed at 0.5: normal-queue opponents are unseen, so both
 * layers measure long-run win rate. Per-match quality is a separate metric
 * (e.g. LoL's computePersonalMatchRating) and must not leak in here.
 */
export interface EloConfig {
  /** Rating and MMR anchor for a player's first season. */
  startRating: number;
  /** Visible-rating (LP) K: clamp(lpDecayRate / games, lpFloor, lpPeak). */
  lpPeak: number;
  lpFloor: number;
  lpDecayRate: number;
  /** Hidden MMR K: same shape, smaller — the skill estimate moves slower than the visible rating. */
  mmrPeak: number;
  mmrFloor: number;
  mmrDecayRate: number;
  /** Gap modulation reaches gapCap at |mmr − rating| = gapScale rating points. */
  gapScale: number;
  gapCap: number;
  /** Season soft reset: new start = start + (finalMmr − start) × carryWeight. */
  softResetCarryWeight: number;
}

export const defaultEloConfig: EloConfig = {
  startRating: 1000,
  lpPeak: 32,
  lpFloor: 28,
  lpDecayRate: 320,
  mmrPeak: 24,
  mmrFloor: 10,
  mmrDecayRate: 240,
  gapScale: 150,
  gapCap: 0.75,
  softResetCarryWeight: 0.5,
};

/** Minimal inputs for one ladder game. */
export interface EloSeedMatch {
  matchId: string;
  /** Unix seconds; defines the play order of the ladder. */
  playedAt: number;
  win: boolean;
}

export interface EloSeriesEntry extends EloSeedMatch {
  ratingBefore: number;
  ratingAfter: number;
  /** Visible-rating delta for this game. */
  delta: number;
  /** Base LP K factor before the gap modulation. */
  kFactor: number;
  mmrBefore: number;
  mmrAfter: number;
  mmrDelta: number;
  /** Ladder game number after this match (1-based, within the series). */
  gamesPlayed: number;
}

/** Base K for a layer: high during placement games, decaying to the floor. */
function layerK(gamesPlayedBefore: number, peak: number, floor: number, decayRate: number): number {
  return Math.max(floor, Math.min(peak, decayRate / Math.max(1, gamesPlayedBefore)));
}

/**
 * Gap modulation: when the MMR sits above the rating the system pushes you up
 * (wins amplified, losses damped), and holds you down when the rating is
 * ahead of the MMR. Full asymmetry at gapScale; symmetric when aligned.
 */
function gapBoost(mmr: number, rating: number, config: EloConfig): number {
  return Math.min(config.gapCap, Math.abs(mmr - rating) / config.gapScale);
}

/**
 * One game update for both layers. `gamesPlayedBefore` is the count of prior
 * ladder games in the series (0 for the first).
 */
export function applyEloGame(
  rating: number,
  mmr: number,
  win: boolean,
  gamesPlayedBefore: number,
  config: EloConfig = defaultEloConfig,
): { ratingAfter: number; delta: number; kFactor: number; mmrAfter: number; mmrDelta: number } {
  const kFactor = Math.round(
    layerK(gamesPlayedBefore, config.lpPeak, config.lpFloor, config.lpDecayRate) * 100,
  ) / 100;
  const mmrK = Math.round(
    layerK(gamesPlayedBefore, config.mmrPeak, config.mmrFloor, config.mmrDecayRate) * 100,
  ) / 100;

  const score = win ? 1 : 0;
  const mmrDelta = Math.round(mmrK * (score - 0.5) * 100) / 100;
  const mmrAfter = Math.round((mmr + mmrDelta) * 100) / 100;

  // s > 0: the MMR is ahead of the rating → push up (wins amplified, losses
  // damped). s < 0: the rating is ahead → hold down (the reverse). The factor
  // attaches to the win and the loss step separately — a naive
  // k×(S−0.5)×(1+boost) would AMPLIFY losses exactly when they must shrink.
  const s = mmr >= rating ? 1 : -1;
  const boost = gapBoost(mmr, rating, config);
  const delta = win
    ? Math.round((kFactor / 2) * (1 + s * boost) * 100) / 100
    : -Math.round((kFactor / 2) * (1 - s * boost) * 100) / 100;
  const ratingAfter = Math.round((rating + delta) * 100) / 100;

  return { ratingAfter, delta, kFactor, mmrAfter, mmrDelta };
}

/**
 * Season soft reset, Riot-style: the new ladder (both layers) starts at the
 * start rating plus a fraction of how far the previous season's final MMR
 * got. Skill carries over; inflation does not.
 */
export function softResetRating(finalMmr: number, config: EloConfig = defaultEloConfig): number {
  return Math.round(config.startRating + (finalMmr - config.startRating) * config.softResetCarryWeight);
}

/**
 * Folds one season's games into per-match entries. Games are ordered by
 * (playedAt, matchId) internally, so the series is deterministic regardless of
 * input order — recomputation is idempotent even when matches arrive late.
 */
export function computeEloSeries(
  matches: readonly EloSeedMatch[],
  config: EloConfig = defaultEloConfig,
): EloSeriesEntry[] {
  const ordered = [...matches].sort((a, b) => a.playedAt - b.playedAt || (a.matchId < b.matchId ? -1 : 1));

  const series: EloSeriesEntry[] = [];
  let rating = config.startRating;
  let mmr = config.startRating;
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const { ratingAfter, delta, kFactor, mmrAfter, mmrDelta } = applyEloGame(rating, mmr, m.win, i, config);
    series.push({
      matchId: m.matchId,
      playedAt: m.playedAt,
      win: m.win,
      ratingBefore: rating,
      ratingAfter,
      delta,
      kFactor,
      mmrBefore: mmr,
      mmrAfter,
      mmrDelta,
      gamesPlayed: i + 1,
    });
    rating = ratingAfter;
    mmr = mmrAfter;
  }
  return series;
}
