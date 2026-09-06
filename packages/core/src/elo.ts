/**
 * ELO rating for personal ladders (e.g. normal games standing in for ranked).
 * Pure and versioned by the consumer: recomputing from zero over the same
 * game set always yields the same series, never an incremental update.
 *
 * There is no opponent rating in these queues (the counterpart is unseen), so
 * every game is scored against an expected result of 0.5: the ladder measures
 * long-run win rate, not per-game domination. Per-match quality is a separate
 * metric (e.g. LoL's computePersonalMatchRating) and must not leak in here.
 */
export interface EloConfig {
  /** Rating a ladder starts from. */
  startRating: number;
  /** K factor cap, in effect during the first games (placement). */
  kPeak: number;
  /** K factor floor once the ladder has settled. */
  kFloor: number;
  /** K = clamp(kDecayRate / gamesPlayed, kFloor, kPeak); 400 ≈ kPeak × 10 placement games. */
  kDecayRate: number;
}

export const defaultEloConfig: EloConfig = {
  startRating: 1000,
  kPeak: 40,
  kFloor: 12,
  kDecayRate: 400,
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
  delta: number;
  kFactor: number;
  /** Ladder game number after this match (1-based). */
  gamesPlayed: number;
}

/**
 * One ELO update: delta = K × (S − 0.5), so a win moves +K/2 and a loss −K/2.
 * `gamesPlayedBefore` is the count of prior ladder games (0 for the first).
 */
export function applyEloGame(
  rating: number,
  win: boolean,
  gamesPlayedBefore: number,
  config: EloConfig = defaultEloConfig,
): { ratingAfter: number; delta: number; kFactor: number } {
  const kFactor = Math.round(
    Math.max(config.kFloor, Math.min(config.kPeak, config.kDecayRate / Math.max(1, gamesPlayedBefore))) * 100,
  ) / 100;
  const delta = Math.round(kFactor * ((win ? 1 : 0) - 0.5) * 100) / 100;
  return { ratingAfter: Math.round((rating + delta) * 100) / 100, delta, kFactor };
}

/**
 * Folds a ladder's games into per-match entries. Games are ordered by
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
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const { ratingAfter, delta, kFactor } = applyEloGame(rating, m.win, i, config);
    series.push({
      matchId: m.matchId,
      playedAt: m.playedAt,
      win: m.win,
      ratingBefore: rating,
      ratingAfter,
      delta,
      kFactor,
      gamesPlayed: i + 1,
    });
    rating = ratingAfter;
  }
  return series;
}
