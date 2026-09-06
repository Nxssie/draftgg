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
  /**
   * Everyone in the game (allies and enemies), when the lobby is known.
   * Without it the game is scored against expected 0.5.
   */
  participants?: EloParticipant[];
}

export interface EloParticipant {
  puuid: string;
  teamId: number;
}

/** How the fold resolves other players' ratings. */
export interface EloSeriesContext {
  /** puuid the series belongs to. */
  ownerPuuid: string;
  /**
   * Latest MMR estimate for any tracked puuid. Undefined/untracked players
   * are assumed to sit at the owner's own rating — the matchmaking prior —
   * so a lobby with no tracked opponents scores exactly E = 0.5.
   */
  mmrOf?: (puuid: string) => number | undefined;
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
 * Expected score for one game. Known tracked players on each side pull the
 * estimate away from 0.5; every untracked seat is substituted with the
 * owner's own rating, so with no tracked opponents this is exactly 0.5.
 */
function expectedScore(own: number, participants: EloParticipant[] | undefined, ctx: EloSeriesContext): number {
  if (!ctx.mmrOf || !participants || participants.length === 0) return 0.5;
  const teamSize = Math.max(1, Math.round(participants.length / 2));
  const ownTeam = participants.find((p) => p.puuid === ctx.ownerPuuid)?.teamId;
  if (ownTeam === undefined) return 0.5;

  let teamSum = 0;
  let teamCount = 0;
  let enemySum = 0;
  let enemyCount = 0;
  for (const p of participants) {
    if (p.puuid === ctx.ownerPuuid) continue;
    const mmr = ctx.mmrOf(p.puuid);
    if (mmr === undefined) continue;
    if (p.teamId === ownTeam) {
      teamSum += mmr;
      teamCount++;
    } else {
      enemySum += mmr;
      enemyCount++;
    }
  }

  // Own rating fills the owner's seat and every untracked one.
  const teamEst = (teamSum + (teamSize - teamCount) * own) / teamSize;
  const enemyEst = (enemySum + (teamSize - enemyCount) * own) / teamSize;
  if (teamEst === enemyEst) return 0.5;
  return 1 / (1 + 10 ** ((enemyEst - teamEst) / 400));
}

/**
 * One game update for both layers. `gamesPlayedBefore` is the count of prior
 * ladder games in the series (0 for the first). Both layers move by K × (S − E):
 * the expected score is 0.5 unless the lobby's participants and the context
 * provide tracked ratings, in which case strong/weak lobbies shift E.
 */
export function applyEloGame(
  rating: number,
  mmr: number,
  win: boolean,
  gamesPlayedBefore: number,
  config: EloConfig = defaultEloConfig,
  ctx?: EloSeriesContext,
  participants?: EloParticipant[],
): { ratingAfter: number; delta: number; kFactor: number; mmrAfter: number; mmrDelta: number } {
  const kFactor = Math.round(
    layerK(gamesPlayedBefore, config.lpPeak, config.lpFloor, config.lpDecayRate) * 100,
  ) / 100;
  const mmrK = Math.round(
    layerK(gamesPlayedBefore, config.mmrPeak, config.mmrFloor, config.mmrDecayRate) * 100,
  ) / 100;

  const score = win ? 1 : 0;
  const expected = expectedScore(mmr, participants, ctx ?? { ownerPuuid: "" });
  const mmrDelta = Math.round(mmrK * (score - expected) * 100) / 100;
  const mmrAfter = Math.round((mmr + mmrDelta) * 100) / 100;

  // s > 0: the MMR is ahead of the rating → push up (wins amplified, losses
  // damped). s < 0: the rating is ahead → hold down (the reverse). The factor
  // attaches to the win and the loss step separately — a naive
  // k×(S−E)×(1+boost) would AMPLIFY losses exactly when they must shrink.
  const s = mmr >= rating ? 1 : -1;
  const boost = gapBoost(mmr, rating, config);
  const delta = Math.round(kFactor * (score - expected) * (win ? 1 + s * boost : 1 - s * boost) * 100) / 100;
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
  ctx?: EloSeriesContext,
): EloSeriesEntry[] {
  const ordered = [...matches].sort((a, b) => a.playedAt - b.playedAt || (a.matchId < b.matchId ? -1 : 1));

  const series: EloSeriesEntry[] = [];
  let rating = config.startRating;
  let mmr = config.startRating;
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const { ratingAfter, delta, kFactor, mmrAfter, mmrDelta } = applyEloGame(rating, mmr, m.win, i, config, ctx, m.participants);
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
