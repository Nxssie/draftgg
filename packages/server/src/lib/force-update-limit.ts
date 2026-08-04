/**
 * Per-player rate limit for manual profile updates (the ranked detail page's
 * "Sync now"). Riot's API is quota'd, so a visitor can force a sync at most
 * once per window. In-memory on purpose: a single server instance owns the
 * limit, and a restart merely resets the window — a 5-minute blip, not a
 * security boundary (the dedup id in Redis already collapses concurrent
 * syncs for the same account).
 */
const FORCE_UPDATE_WINDOW_MS = 5 * 60 * 1000;

const lastTriggeredAt = new Map<string, number>(); // puuid → epoch ms

/** Seconds remaining in the window for this puuid; 0 = a sync may run now. */
export function forceUpdateRemainingSec(puuid: string): number {
  const last = lastTriggeredAt.get(puuid);
  if (last === undefined) return 0;
  return Math.max(0, Math.ceil((last + FORCE_UPDATE_WINDOW_MS - Date.now()) / 1000));
}

/** Records the trigger when the window is open; otherwise reports how long to wait. */
export function tryTriggerForceUpdate(puuid: string): { ok: boolean; remainingSec: number } {
  const remainingSec = forceUpdateRemainingSec(puuid);
  if (remainingSec > 0) return { ok: false, remainingSec };
  lastTriggeredAt.set(puuid, Date.now());
  return { ok: true, remainingSec: 0 };
}
