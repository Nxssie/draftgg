import { useState, useEffect, useMemo, useRef } from "react";
import type { MouseEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { TierBadge, TIER_COLORS } from "@/components/TierBadge";
import { ArrowClockwiseIcon, CollapseIcon, ExpandIcon } from "@/components/icons";
import { MatchHistoryRow, QUEUE_FILTER_OPTIONS, type MatchHistoryMatch, type QueueFilter } from "@/components/MatchHistoryRow";
import { FinishedGamePanel, LiveGamePanel, type FinishedGameResult, type LiveGame, type LastMatchStats } from "@/components/LiveGamePanel";
import { useDdragonVersion } from "@/components/RiotIcons";
import { formatRelative } from "@/lib/format";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

type HistoryPoint = {
  snapshotAt: number;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
};

type RankedResult = {
  playedAt: number;
  win: boolean;
};

type DuoEntry = {
  puuid: string;
  account: { gameName: string; tagLine: string; platform: string; profileIconId: number | null };
  games: number;
  wins: number;
  losses: number;
  lastPlayedAt: number;
};

type PlayerData = {
  gameId: string;
  queue: string;
  queues: { id: string; label: string }[];
  // Summoner identity only — this page is public, so the linked Discord
  // account (avatar/display name) is deliberately never exposed here.
  account: {
    gameName: string;
    tagLine: string;
    platform: string;
    region: string;
    lastSyncAt: number | null;
    profileIconId: number | null;
  };
  standing: { tier: string; rank: string; leaguePoints: number; wins: number; losses: number; updatedAt: number } | null;
  history: HistoryPoint[];
  rankedMatches: RankedResult[];
  /** Seconds until the next manual sync may run; 0 = ready. */
  forceUpdateWaitSec: number;
};

const DAY_OPTIONS = [7, 30, 60, 90] as const;
type Days = (typeof DAY_OPTIONS)[number];

// Ladder scale for the evolution chart. Raw LP is 0-100 per division, so a
// plain LP axis is meaningless — map to a continuous ladder position instead:
// each division is 100 units, and LP (0-100) is the position within it. A
// promotion therefore reads as a step across division bands, and the slope
// inside a band is the LP pace. Apex tiers (MASTER+) report division "I"
// with unbounded LP; clamp so the position stays inside the tier's band.
const TIER_ORDER = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const DIVISION_ORDER = ["IV", "III", "II", "I"];

function ladderPosition(tier: string, rank: string, leaguePoints: number): number {
  const t = Math.max(0, TIER_ORDER.indexOf(tier.toUpperCase()));
  const d = Math.max(0, DIVISION_ORDER.indexOf(rank.toUpperCase()));
  return t * 400 + d * 100 + Math.min(Math.max(leaguePoints, 0), 100);
}

const tierColor = (tier: string) => TIER_COLORS[tier.toUpperCase()] ?? "#bec5cc";

function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function fmtWait(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

// Hand-rolled SVG chart — one dependency fewer than a chart lib, and it
// matches the table's restrained style. Y axis is ladder position (division
// bands, LP pace inside each), X is time; hover snaps to the nearest snapshot.
function LpChart({ points, days, now }: { points: HistoryPoint[]; days: Days; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const W = 720;
  const H = 220;
  const PAD = { top: 14, right: 14, bottom: 26, left: 12 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const tEnd = Math.max(now, points[points.length - 1].snapshotAt);
  const tStart = tEnd - days * 86400;

  const positions = points.map((p) => ladderPosition(p.tier, p.rank, p.leaguePoints));
  // Pad to full division boundaries so the current band is fully visible.
  const min = Math.floor(Math.min(...positions) / 100) * 100;
  const max = Math.ceil(Math.max(...positions) / 100) * 100;
  const span = Math.max(max - min, 1);

  const x = (t: number) => PAD.left + ((t - tStart) / (tEnd - tStart)) * innerW;
  const y = (pos: number) => PAD.top + (1 - (pos - min) / span) * innerH;

  // Tier bands (400 ladder units each) tinted with the tier's color; the
  // player's trajectory reads as crossing bands on promotion.
  const firstTier = Math.max(0, Math.floor(min / 400));
  const lastTier = Math.min(9, Math.floor((max - 1) / 400));
  const bands: { tier: string; yTop: number; yBottom: number }[] = [];
  for (let t = firstTier; t <= lastTier; t++) {
    const top = Math.min(max, (t + 1) * 400);
    const bottom = Math.max(min, t * 400);
    bands.push({ tier: TIER_ORDER[t], yTop: y(top), yBottom: y(bottom) });
  }

  // Division edges (every 100 units); tier edges draw slightly stronger.
  const boundaries: { pos: number; y: number; strong: boolean }[] = [];
  for (let pos = Math.ceil(min / 100) * 100; pos < max; pos += 100) {
    boundaries.push({ pos, y: y(pos), strong: pos % 400 === 0 });
  }

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.snapshotAt).toFixed(1)},${y(positions[i]).toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${x(points[points.length - 1].snapshotAt).toFixed(1)},${PAD.top + innerH} L${x(points[0].snapshotAt).toFixed(1)},${PAD.top + innerH} Z`;

  // Daily snapshots make long windows dense; keep dots only for short series
  // (and the hovered point) so a 90d view reads as a clean line.
  const showDots = points.length <= 60;

  const xTicks = [0, 1, 2, 3].map((i) => tStart + ((tEnd - tStart) * i) / 3);

  function handleMove(e: MouseEvent) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const t = tStart + ((e.clientX - rect.left) / rect.width) * (tEnd - tStart);
    let best = 0;
    let bestDist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(p.snapshotAt - t);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    setHover(best);
  }

  const hoverPoint = hover !== null ? points[hover] : null;

  return (
    <div ref={ref} className="relative" onMouseMove={handleMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ aspectRatio: `${W} / ${H}`, display: "block" }}>
        <defs>
          <linearGradient id="ladderArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e3c565" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#e3c565" stopOpacity="0" />
          </linearGradient>
        </defs>

        {bands.map((b) => (
          <g key={b.tier}>
            <rect x={PAD.left} y={b.yTop} width={innerW} height={Math.max(0, b.yBottom - b.yTop)}
              fill={`${tierColor(b.tier)}10`} />
            <text x={W - PAD.right - 6} y={Math.min(Math.max((b.yTop + b.yBottom) / 2, PAD.top + 8), H - PAD.bottom - 8)}
              fontSize="9" fontFamily="monospace" fill={`${tierColor(b.tier)}80`} textAnchor="end">
              {b.tier}
            </text>
          </g>
        ))}

        {boundaries.map((b, i) => (
          <line key={i} x1={PAD.left} x2={W - PAD.right} y1={b.y} y2={b.y}
            stroke={b.strong ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)"} />
        ))}

        {xTicks.map((t, i) => (
          <text key={i} x={x(t)} y={H - 8} fontSize="9" fontFamily="monospace" fill="rgba(190,197,204,0.35)" textAnchor="middle">
            {fmtDate(t)}
          </text>
        ))}

        <path d={areaPath} fill="url(#ladderArea)" />
        <path d={linePath} fill="none" stroke="#e3c565" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />

        {points.map((p, i) =>
          showDots || hover === i ? (
            <circle key={i} cx={x(p.snapshotAt)} cy={y(positions[i])} r={hover === i ? 4.5 : 2.5}
              fill="#e3c565" stroke="#08080f" strokeWidth="1" />
          ) : null,
        )}

        {hoverPoint && (
          <line x1={x(hoverPoint.snapshotAt)} x2={x(hoverPoint.snapshotAt)} y1={PAD.top} y2={PAD.top + innerH}
            stroke="rgba(227,197,101,0.35)" strokeDasharray="3 3" />
        )}
      </svg>

      {hoverPoint && (
        <div
          className="absolute z-10 pointer-events-none -translate-x-1/2 -translate-y-[calc(100%+14px)] whitespace-nowrap rounded-lg border px-4 py-3"
          style={{
            left: `${clamp((x(hoverPoint.snapshotAt) / W) * 100, 16, 84)}%`,
            top: `${(y(positions[hover]) / H) * 100}%`,
            background: "#0c0d12",
            borderColor: "rgba(227,197,101,0.3)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
          }}
        >
          <p className="text-[10px] font-mono uppercase tracking-wide leading-none text-fg-label">
            {fmtDate(hoverPoint.snapshotAt)}
          </p>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-[14px] font-semibold leading-none" style={{ color: tierColor(hoverPoint.tier) }}>
              {hoverPoint.tier} {hoverPoint.rank}
            </span>
            <span className="text-[13px] font-mono leading-none" style={{ color: "#e3c565" }}>
              {hoverPoint.leaguePoints} LP
            </span>
          </div>
          <p className="text-[11px] font-mono leading-none mt-1.5 text-fg-label">
            {hoverPoint.wins}W – {hoverPoint.losses}L
          </p>
        </div>
      )}
    </div>
  );
}

// Rolling window for the winrate line — long enough to smooth noise, short
// enough to still show a hot/cold streak.
const ROLL_WINDOW = 10;

// W/L strip (per-match result, time-scaled) + a rolling winrate line above
// it. The strip is the "genuinely reconstructable" evolution: real per-match
// outcomes from match-v5, unlike LP-per-game which Riot never exposes.
function WinLossChart({ results, days, now }: { results: RankedResult[]; days: Days; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const W = 720;
  const H = 170;
  const PAD = { top: 10, right: 14, bottom: 30, left: 12 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const barMaxH = 12;

  const tEnd = Math.max(now, results[results.length - 1].playedAt);
  const tStart = tEnd - days * 86400;
  const x = (t: number) => PAD.left + ((t - tStart) / (tEnd - tStart)) * innerW;
  const y = (winrate: number) => PAD.top + (1 - winrate / 100) * innerH;
  const barBase = PAD.top + innerH;

  const rollingWinrate = results.map((_, i) => {
    const windowSlice = results.slice(Math.max(0, i - ROLL_WINDOW + 1), i + 1);
    return (windowSlice.filter((m) => m.win).length / windowSlice.length) * 100;
  });

  const linePath = results
    .map((m, i) => `${i === 0 ? "M" : "L"}${x(m.playedAt).toFixed(1)},${y(rollingWinrate[i]).toFixed(1)}`)
    .join(" ");

  const barW = clamp(innerW / results.length - 1, 2, 6);
  const xTicks = [0, 1, 2, 3].map((i) => tStart + ((tEnd - tStart) * i) / 3);

  function handleMove(e: MouseEvent) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const t = tStart + ((e.clientX - rect.left) / rect.width) * (tEnd - tStart);
    let best = 0;
    let bestDist = Infinity;
    results.forEach((m, i) => {
      const d = Math.abs(m.playedAt - t);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    setHover(best);
  }

  const hoverMatch = hover !== null ? results[hover] : null;

  return (
    <div ref={ref} className="relative" onMouseMove={handleMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ aspectRatio: `${W} / ${H}`, display: "block" }}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(50)} y2={y(50)} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />

        {results.map((m, i) => (
          <rect
            key={i}
            x={x(m.playedAt) - barW / 2}
            y={m.win ? barBase - barMaxH : barBase}
            width={barW}
            height={barMaxH}
            rx={1}
            fill={m.win ? "rgba(191,208,202,0.55)" : "rgba(213,120,120,0.55)"}
            opacity={hover === null || hover === i ? 1 : 0.5}
          />
        ))}

        <path d={linePath} fill="none" stroke="#d5b9cc" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />

        {xTicks.map((t, i) => (
          <text key={i} x={x(t)} y={H - 8} fontSize="9" fontFamily="monospace" fill="rgba(190,197,204,0.35)" textAnchor="middle">
            {fmtDate(t)}
          </text>
        ))}

        {hoverMatch && (
          <line x1={x(hoverMatch.playedAt)} x2={x(hoverMatch.playedAt)} y1={PAD.top} y2={barBase}
            stroke="rgba(213,185,204,0.35)" strokeDasharray="3 3" />
        )}
      </svg>

      {hoverMatch && hover !== null && (
        <div
          className="absolute z-10 pointer-events-none -translate-x-1/2 -translate-y-[calc(100%+14px)] whitespace-nowrap rounded-lg border px-4 py-3"
          style={{
            left: `${clamp((x(hoverMatch.playedAt) / W) * 100, 16, 84)}%`,
            top: `${(y(rollingWinrate[hover]) / H) * 100}%`,
            background: "#0c0d12",
            borderColor: "rgba(213,185,204,0.3)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
          }}
        >
          <p className="text-[10px] font-mono uppercase tracking-wide leading-none text-fg-label">
            {fmtDate(hoverMatch.playedAt)}
          </p>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-[14px] font-semibold leading-none"
              style={{ color: hoverMatch.win ? "#bfd0ca" : "#e0a0a0" }}>
              {hoverMatch.win ? "Win" : "Loss"}
            </span>
            <span className="text-[13px] font-mono leading-none" style={{ color: "#d5b9cc" }}>
              {Math.round(rollingWinrate[hover])}%
            </span>
          </div>
          <p className="text-[11px] font-mono leading-none mt-1.5 text-fg-label">
            last {Math.min(ROLL_WINDOW, hover + 1)} games
          </p>
        </div>
      )}
    </div>
  );
}

function ExpandButton({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      title={expanded ? "Collapse" : "Expand"}
      className="size-8 rounded-lg border-line-strong text-fg-muted shrink-0"
    >
      {expanded ? <CollapseIcon className="w-4 h-4" /> : <ExpandIcon className="w-4 h-4" />}
    </Button>
  );
}

export function PlayerDetailPage() {
  const { puuid } = useParams<{ puuid: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [queue, setQueue] = useState<string | null>(searchParams.get("queue"));
  const [days, setDays] = useState<Days>(7);
  const [data, setData] = useState<PlayerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [waitSec, setWaitSec] = useState(0); // countdown for the manual-sync rate limit
  const [matches, setMatches] = useState<MatchHistoryMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesHasMore, setMatchesHasMore] = useState(false);
  const [loadingMoreMatches, setLoadingMoreMatches] = useState(false);
  const [matchQueueFilter, setMatchQueueFilter] = useState<QueueFilter>("all");
  // Live game state — polled every 30s (the server caches for 30s, so an
  // idle player costs one Riot call per interval, not more). The last live
  // snapshot is kept after the game ends so the panel can show the real
  // result once match-v5 publishes it.
  const [liveGame, setLiveGame] = useState<LiveGame | null>(null);
  const liveRef = useRef<LiveGame | null>(null);
  const [endedLive, setEndedLive] = useState<LiveGame | null>(null);
  const [endedResult, setEndedResult] = useState<FinishedGameResult | null>(null);
  const [resultUnavailable, setResultUnavailable] = useState(false);
  const [liveLastStats, setLiveLastStats] = useState<Record<string, LastMatchStats> | null>(null);
  const [liveQueueLabel, setLiveQueueLabel] = useState<string | null>(null);
  // Which chart (if any) the user has expanded to full width; the other
  // stays at its default half-width and simply wraps to the next row.
  const [expandedChart, setExpandedChart] = useState<"ladder" | "winrate" | null>(null);
  const [duos, setDuos] = useState<DuoEntry[] | null>(null);
  const ddragonVersion = useDdragonVersion();

  // Duo winrates span every synced queue, so they load once per player and
  // stay independent of the queue/day filters.
  useEffect(() => {
    if (!puuid) return;
    setDuos(null);
    fetch(`/api/leaderboards/ranked/players/${encodeURIComponent(puuid)}/duos`)
      .then((r) => r.json())
      .then((d) => setDuos(d.duos ?? []))
      .catch(() => setDuos([]));
  }, [puuid]);

  const playerUrl = (p: string, q: string | null) =>
    `/api/leaderboards/ranked/players/${encodeURIComponent(p)}` +
    `?queue=${encodeURIComponent(q ?? "RANKED_SOLO_5x5")}&days=90`;

  // Always fetch the widest window (90d) so the day selector can flip
  // instantly client-side instead of refetching per window.
  useEffect(() => {
    if (!puuid) return;
    setLoading(true);
    fetch(playerUrl(puuid, queue))
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [puuid, queue]);

  const matchesUrl = (offset: number) => {
    const params = new URLSearchParams({ offset: String(offset) });
    if (matchQueueFilter !== "all") params.set("queueId", String(matchQueueFilter));
    return `/api/leaderboards/ranked/players/${encodeURIComponent(puuid!)}/matches?${params}`;
  };

  // Match history is fetched independently of the rest of the page (which
  // covers standing/LP/win-rate) so the queue filter can refetch just this
  // list without reloading everything else.
  useEffect(() => {
    if (!puuid) return;
    setMatchesLoading(true);
    fetch(matchesUrl(0))
      .then((r) => r.json())
      .then((d) => {
        setMatches(d.matches ?? []);
        setMatchesHasMore(Boolean(d.hasMore));
      })
      .catch(() => setMatches([]))
      .finally(() => setMatchesLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puuid, matchQueueFilter]);

  // Live game poll: once on mount and every 30s while the page is open. The
  // server-side 30s TTL cache means a fresh page + the poll never double-hit
  // Riot for the same 30s window; unmounting stops the interval.
  useEffect(() => {
    if (!puuid) return;
    let cancelled = false;
    const check = () => {
      fetch(`/api/leaderboards/ranked/players/${encodeURIComponent(puuid!)}/live-game`)
        .then((r) => r.json())
        .then((d) => {
          if (cancelled) return;
          const game = d.liveGame ?? null;
          if (game) {
            liveRef.current = game;
            setLiveGame(game);
            setEndedLive(null);
            setEndedResult(null);
            setResultUnavailable(false);
          } else {
            // Game over: keep the last snapshot so the panel can fetch and
            // show the real result (see the result effect below).
            if (liveRef.current) setEndedLive(liveRef.current);
            liveRef.current = null;
            setLiveGame(null);
          }
          setLiveLastStats(d.lastStats ?? null);
          setLiveQueueLabel(d.queueLabel ?? null);
        })
        .catch(() => {});
    };
    check();
    const iv = setInterval(check, 30_000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [puuid]);

  // Real result of the game that just ended. match-v5 publishes it a couple
  // of minutes late, so retry for ~5 minutes before giving up quietly — the
  // game then appears in Match History on the next account sync anyway.
  useEffect(() => {
    if (!puuid || !endedLive || endedResult || resultUnavailable) return;
    let cancelled = false;
    const retry = (n: number) => {
      if (n >= 10) {
        setResultUnavailable(true);
        return;
      }
      setTimeout(() => {
        if (!cancelled) tryFetch(n + 1);
      }, 30_000);
    };
    const tryFetch = (n: number) => {
      fetch(
        `/api/leaderboards/ranked/players/${encodeURIComponent(puuid)}/live-game/result` +
          `?spectatorGameId=${encodeURIComponent(endedLive.gameId)}`,
      )
        .then((r) => r.json())
        .then((d) => {
          if (cancelled) return;
          if (d.match) {
            setEndedResult(d.match);
            return;
          }
          retry(n);
        })
        .catch(() => {
          if (!cancelled) retry(n);
        });
    };
    tryFetch(0);
    return () => {
      cancelled = true;
    };
  }, [puuid, endedLive, endedResult, resultUnavailable]);

  function loadMoreMatches() {
    if (!puuid) return;
    setLoadingMoreMatches(true);
    fetch(matchesUrl(matches.length))
      .then((r) => r.json())
      .then((d) => {
        setMatches((prev) => [...prev, ...(d.matches ?? [])]);
        setMatchesHasMore(Boolean(d.hasMore));
      })
      .catch(() => {})
      .finally(() => setLoadingMoreMatches(false));
  }

  // Adopt the server-side rate-limit window on (re)load so the button stays
  // disabled across page reloads, not just within one visit.
  useEffect(() => {
    if (data && data.forceUpdateWaitSec > 0) setWaitSec(data.forceUpdateWaitSec);
  }, [data?.forceUpdateWaitSec]);

  useEffect(() => {
    if (waitSec <= 0) return;
    const iv = setInterval(() => setWaitSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(iv);
  }, [waitSec > 0]);

  async function handleForceUpdate() {
    if (!puuid || syncing) return;
    setSyncing(true);
    const triggerTs = Date.now() / 1000;
    try {
      const res = await fetch(
        `/api/leaderboards/ranked/players/${encodeURIComponent(puuid)}/update`,
        { method: "POST" },
      );
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) {
        setWaitSec(body.retryAfterSec ?? 300);
        setSyncing(false);
        return;
      }
      if (!res.ok) {
        setSyncing(false);
        return;
      }
    } catch {
      setSyncing(false);
      return;
    }

    // The job runs async in the worker; poll until lastSyncAt moves past the
    // trigger (or give up after 2 min) and swap in the fresh player data.
    setWaitSec(300);
    const poll = async () => {
      try {
        const r = await fetch(playerUrl(puuid, queue));
        const d = await r.json();
        if (d?.account?.lastSyncAt && d.account.lastSyncAt >= triggerTs - 5) {
          setData(d);
          setSyncing(false);
          return;
        }
      } catch {
        // keep polling — a transient network blip must not abort the sync
      }
      if (Date.now() / 1000 - triggerTs > 120) {
        setSyncing(false);
        return;
      }
      setTimeout(poll, 5000);
    };
    setTimeout(poll, 4000);
  }

  const { points, rankedResults, now } = useMemo(() => {
    if (!data) return { points: [] as HistoryPoint[], rankedResults: [] as RankedResult[], now: Date.now() / 1000 };
    const now = Date.now() / 1000;
    const cutoff = now - days * 86400;
    return {
      points: data.history.filter((p) => p.snapshotAt >= cutoff),
      rankedResults: data.rankedMatches.filter((m) => m.playedAt >= cutoff),
      now,
    };
  }, [data, days]);

  const queueLabel = data?.queues.find((q) => q.id === data.queue)?.label ?? "";

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-4 w-16 rounded bg-white/[0.04]" />
        <Skeleton className="h-24 rounded-2xl bg-surface" />
        <Skeleton className="h-64 rounded-2xl bg-surface" />
        <Skeleton className="h-48 rounded-2xl bg-surface" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-6">
        <Link to="/ranked" className="text-meta text-fg-subtle">
          ← Ranked
        </Link>
        <EmptyState>Player not found.</EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <Link to="/ranked" className="text-meta text-fg-subtle transition-colors">
        ← Ranked
      </Link>

      {/* Header */}
      <div className="border-b border-line pb-6">
        <div className="flex items-center gap-4">
          <Avatar className="size-12 after:hidden">
            {data.account.profileIconId && ddragonVersion && (
              <AvatarImage
                src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${data.account.profileIconId}.png`}
                alt={data.account.gameName}
                style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
              />
            )}
            <AvatarFallback className="border border-primary-line bg-primary-tint text-lg font-medium text-primary">
              {data.account.gameName.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight truncate text-foreground">
              {data.account.gameName}
              <span className="text-[rgba(210,213,216,0.3)]">#{data.account.tagLine}</span>
            </h1>
            <p className="mt-0.5 truncate text-meta text-fg-muted">
              {data.account.platform.toUpperCase()}
              {data.account.lastSyncAt && (
                <>{" · Synced "}{formatRelative(data.account.lastSyncAt)}</>
              )}
            </p>
            {liveGame && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-red-400">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500/60" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-red-500" />
                </span>
                Live now
              </p>
            )}
          </div>
          <div className="ml-auto flex flex-col items-end gap-1 shrink-0">
            {data.standing ? (
              <>
                <TierBadge tier={data.standing.tier} division={data.standing.rank} leaguePoints={data.standing.leaguePoints} />
                <p className="text-[11px] font-mono text-fg-muted">
                  {data.standing.wins}W – {data.standing.losses}L
                </p>
              </>
            ) : (
              <p className="text-meta text-fg-subtle">Not placed in {queueLabel || data.queue}</p>
            )}
          </div>
        </div>

        {/* Queue filter + manual sync */}
        {data.queues.length > 0 && (
          <div className="flex items-center justify-between gap-4 mt-5">
            <ToggleGroup
              value={[data.queue]}
              onValueChange={(v) => {
                if (!v[0]) return;
                setQueue(v[0]);
                setSearchParams({ queue: v[0] });
              }}
            >
              {data.queues.map((q) => (
                <ToggleGroupItem key={q.id} value={q.id}>
                  {q.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>

            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant={syncing ? "default" : "muted"}
                    size="sm"
                    onClick={handleForceUpdate}
                    disabled={syncing || waitSec > 0}
                    className={syncing ? undefined : "text-[rgba(190,197,204,0.45)]"}
                  />
                }
              >
                <ArrowClockwiseIcon className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? "Syncing…" : waitSec > 0 ? `Sync in ${fmtWait(waitSec)}` : "Sync now"}
              </TooltipTrigger>
              <TooltipContent>
                {waitSec > 0
                  ? "Manual sync is rate-limited to once per 5 minutes"
                  : "Fetch the latest matches and rank from Riot now"}
              </TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>

      {liveGame ? (
        <LiveGamePanel
          liveGame={liveGame}
          lastStats={liveLastStats}
          queueLabel={liveQueueLabel}
          ddragonVersion={ddragonVersion}
        />
      ) : endedLive ? (
        <FinishedGamePanel
          liveGame={endedLive}
          result={endedResult}
          queueLabel={liveQueueLabel}
          resultUnavailable={resultUnavailable}
          ddragonVersion={ddragonVersion}
        />
      ) : null}

      {/* LP + win-rate evolution — one shared time-range selector for both cards */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <p className="eyebrow">Performance Evolution</p>
          <ToggleGroup value={[String(days)]} onValueChange={(v) => v[0] && setDays(Number(v[0]) as Days)} size="sm">
            {DAY_OPTIONS.map((d) => (
              <ToggleGroupItem key={d} value={String(d)} className="rounded-lg bg-transparent border-white/[0.06] font-mono">
                {d}d
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* LP evolution */}
          <div className={`rounded-2xl border border-line bg-surface p-5 ${expandedChart === "ladder" ? "lg:col-span-2" : ""}`}>
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <p className="eyebrow">Ladder Evolution</p>
                <p className="mt-1 text-label text-fg-subtle">
                  {queueLabel || data.queue} · tier/division position over time — LP pace is the slope inside each division
                </p>
              </div>
              <ExpandButton
                expanded={expandedChart === "ladder"}
                onClick={() => setExpandedChart(expandedChart === "ladder" ? null : "ladder")}
              />
            </div>

            {points.length >= 2 ? (
              <LpChart points={points} days={days} now={now} />
            ) : (
              <div className="h-[220px] flex flex-col items-center justify-center text-center">
                <p className="text-meta text-fg-muted">Not enough history yet</p>
                <p className="mt-1 max-w-sm text-label text-fg-ghost">
                  LP snapshots are recorded daily — check back after a few days of games.
                </p>
              </div>
            )}
          </div>

          {/* Win rate evolution */}
          <div className={`rounded-2xl border border-line bg-surface p-5 ${expandedChart === "winrate" ? "lg:col-span-2" : ""}`}>
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <p className="eyebrow">Win Rate</p>
                <p className="mt-1 text-label text-fg-subtle">
                  {queueLabel || data.queue} · per-match result over time, line is rolling winrate over the last {ROLL_WINDOW}
                </p>
              </div>
              <ExpandButton
                expanded={expandedChart === "winrate"}
                onClick={() => setExpandedChart(expandedChart === "winrate" ? null : "winrate")}
              />
            </div>

            {rankedResults.length >= 2 ? (
              <WinLossChart results={rankedResults} days={days} now={now} />
            ) : (
              <div className="h-[170px] flex flex-col items-center justify-center text-center">
                <p className="text-meta text-fg-muted">Not enough history yet</p>
                <p className="mt-1 max-w-sm text-label text-fg-ghost">
                  Matches are recorded on each sync — check back after a few games in this queue.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Duo winrates — shared games with other ranked-pool players */}
      <div className="rounded-2xl border border-line bg-surface p-5">
        <div className="mb-4">
          <p className="eyebrow">Duo Winrates</p>
          <p className="mt-1 text-label text-fg-subtle">
            Shared games with other ranked-pool players — any queue, remakes excluded
          </p>
        </div>

        {duos === null ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 rounded-xl bg-white/[0.04]" />
            ))}
          </div>
        ) : duos.length === 0 ? (
          <EmptyState className="p-8">No shared games with tracked players yet.</EmptyState>
        ) : (
          <div className="space-y-1">
            {duos.map((d) => {
              const wr = Math.round((d.wins / d.games) * 100);
              const color = wr >= 50 ? "#bfd0ca" : "#e0a0a0";
              return (
                <Link
                  key={d.puuid}
                  to={`/ranked/players/${d.puuid}?queue=RANKED_SOLO_5x5`}
                  className="flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-white/[0.04]"
                >
                  <Avatar className="size-8 after:hidden">
                    {d.account.profileIconId && ddragonVersion && (
                      <AvatarImage
                        src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${d.account.profileIconId}.png`}
                        alt={d.account.gameName}
                        style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
                      />
                    )}
                    <AvatarFallback className="border border-primary-line bg-primary-tint text-[11px] font-medium text-primary">
                      {d.account.gameName[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="text-[14px] truncate text-foreground">
                      {d.account.gameName}
                      <span className="text-[rgba(210,213,216,0.3)]">#{d.account.tagLine}</span>
                    </p>
                    <p className="text-label truncate text-fg-subtle">{d.account.platform.toUpperCase()}</p>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-4">
                    <p className="font-mono text-ui text-foreground">
                      {d.wins}
                      <span className="text-fg-glyph">–</span>
                      {d.losses}
                    </p>
                    <div className="w-24">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono text-[13px]" style={{ color }}>
                          {wr}%
                        </span>
                        <span className="font-mono text-[10px] text-fg-ghost">{d.games}g</span>
                      </div>
                      <div className="mt-1 h-1 rounded bg-white/[0.06]">
                        <div className="h-1 rounded" style={{ width: `${wr}%`, background: color }} />
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {/* Match history */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <p className="eyebrow">Match History</p>
          <ToggleGroup
            value={[String(matchQueueFilter)]}
            onValueChange={(v) => {
              const next = v[0];
              if (next) setMatchQueueFilter(next === "all" ? "all" : (Number(next) as QueueFilter));
            }}
            size="sm"
          >
            {QUEUE_FILTER_OPTIONS.map((opt) => (
              <ToggleGroupItem
                key={opt.id}
                value={String(opt.id)}
                className="rounded-lg bg-transparent border-white/[0.06]"
              >
                {opt.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        {matchesLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 rounded-2xl bg-surface" />
            ))}
          </div>
        ) : matches.length === 0 ? (
          <EmptyState className="p-8">
            {matchQueueFilter === "all"
              ? "No matches synced yet — they appear after the next account sync."
              : "No matches in this queue yet."}
          </EmptyState>
        ) : (
          <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
            {matches.map((m) => (
              <MatchHistoryRow
                key={m.matchId}
                match={m}
                puuid={puuid!}
                detailUrl={`/api/leaderboards/ranked/players/${encodeURIComponent(puuid!)}/matches/${m.matchId}`}
                ddragonVersion={ddragonVersion}
              />
            ))}
          </div>
        )}

        {matchesHasMore && (
          <div className="flex justify-center pt-3">
            <Button
              variant="muted"
              size="xs"
              className="px-4 py-2 text-[rgba(190,197,204,0.5)]"
              onClick={loadMoreMatches}
              disabled={loadingMoreMatches}
            >
              {loadingMoreMatches ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
