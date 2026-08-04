import { useEffect, useState } from "react";
import { ChampionIcon, ItemIcon } from "./RiotIcons";
import { formatRelative } from "../pages/RankedPage";

export type MatchHistoryStats = {
  cs?: number;
  champLevel?: number;
  visionScore?: number;
  goldEarned?: number;
  damageDealtToChampions?: number;
  wardsPlaced?: number;
  wardsKilled?: number;
  largestMultiKill?: number;
};

export type MatchHistoryMatch = {
  matchId: string;
  playedAt: number;
  durationSec: number;
  patch: string;
  queueId: number;
  championName: string;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  stats: MatchHistoryStats;
  rating: number | null;
};

type MatchBuild = {
  items: number[];
  itemEvents: { t: number; itemId: number }[];
};

type MatchupParticipant = {
  puuid: string;
  gameName: string;
  tagLine: string;
  championName: string;
  teamId: number;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  items: number[];
};

type Matchup = {
  matchId: string;
  durationSec: number;
  participants: MatchupParticipant[];
};

const ROLE_LABELS: Record<string, string> = {
  TOP: "TOP",
  JUNGLE: "JG",
  MIDDLE: "MID",
  BOTTOM: "BOT",
  UTILITY: "SUPP",
};

const ROLE_ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

const QUEUE_LABELS: Record<number, string> = {
  400: "Normal",
  420: "SoloQ",
  430: "Blind",
  440: "Flex",
  450: "ARAM",
  1700: "Arena",
  1900: "URF",
};

/** Match history queue filter: "all" (every queue, incl. normals/ARAM) or one ranked queueId. */
export type QueueFilter = "all" | 420 | 440;

export const QUEUE_FILTER_OPTIONS: { id: QueueFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: 420, label: "SoloQ" },
  { id: 440, label: "Flex" },
];

export function formatMatchDuration(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** Purchases made within the same shop visit cluster into one trip. */
function groupPurchases(events: { t: number; itemId: number }[], maxGapSec = 60): { t: number; itemIds: number[] }[] {
  const trips: { t: number; itemIds: number[] }[] = [];
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    const last = trips[trips.length - 1];
    if (last && e.t - last.t <= maxGapSec) last.itemIds.push(e.itemId);
    else trips.push({ t: e.t, itemIds: [e.itemId] });
  }
  return trips;
}

/**
 * Purchase history as a sequential chain of shop trips (op.gg style): each
 * trip is a tight grid of item icons with its game-time label underneath,
 * chained by "›" separators in a flex-wrap row so trips flow left to right
 * and wrap onto a new line once the row runs out of width.
 */
function PurchaseTimeline({
  events,
  durationSec,
  patch,
  latestVersion,
}: {
  events: { t: number; itemId: number }[];
  durationSec: number;
  patch: string;
  latestVersion: string | null;
}) {
  const trips = groupPurchases(events, Math.max(60, Math.round(durationSec * 0.05)));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {trips.map((trip, i) => (
        <div key={trip.t} className="flex items-center gap-2">
          {i > 0 && (
            <svg viewBox="0 0 16 16" fill="none" className="w-5 h-5 shrink-0" style={{ color: "rgba(190,197,204,0.3)" }}>
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <div className="flex flex-col items-center gap-1.5 py-1">
            <div className="flex flex-wrap justify-center gap-1" style={{ maxWidth: 116 }}>
              {trip.itemIds.map((id, j) => (
                <ItemIcon key={`${id}-${j}`} itemId={id} patch={patch} latestVersion={latestVersion} size={34} />
              ))}
            </div>
            <span className="text-[12px] font-mono leading-none" style={{ color: "rgba(190,197,204,0.4)" }}>
              {Math.round(trip.t / 60)} min
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function RatingBadge({ rating }: { rating: number | null }) {
  if (rating === null) return null;

  const [color, background, borderColor] =
    rating >= 8
      ? ["#f2f1ec", "rgba(242,241,236,0.1)", "rgba(242,241,236,0.25)"]
      : rating >= 6.5
        ? ["#bfd0ca", "rgba(191,208,202,0.1)", "rgba(191,208,202,0.25)"]
        : rating >= 4.5
          ? ["rgba(210,213,216,0.65)", "rgba(210,213,216,0.05)", "rgba(210,213,216,0.14)"]
          : ["#d5b9cc", "rgba(213,185,204,0.1)", "rgba(213,185,204,0.25)"];

  return (
    <div className="shrink-0 rounded-lg border px-2.5 py-1 text-center" style={{ background, borderColor }}>
      <p className="text-[13px] font-mono font-semibold leading-none" style={{ color }}>
        {rating.toFixed(2)}
      </p>
      <p className="text-[9px] mt-0.5 uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
        Rating
      </p>
    </div>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border px-3 py-2" style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
      <p className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "rgba(190,197,204,0.28)" }}>{label}</p>
      <p className="text-[14px] font-mono mt-0.5" style={{ color: "#d2d5d8" }}>{value}</p>
    </div>
  );
}

function StatsTab({ match }: { match: MatchHistoryMatch }) {
  const minutes = Math.max(1, match.durationSec / 60);
  const s = match.stats ?? {};
  const perMin = (v: number | undefined) => ((v ?? 0) / minutes).toFixed(1);
  const kda = match.deaths === 0 ? "Perfect" : ((match.kills + match.assists) / match.deaths).toFixed(2);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <StatCell label="KDA" value={kda} />
      <StatCell label="CS" value={`${s.cs ?? 0} (${perMin(s.cs)}/m)`} />
      <StatCell label="Vision" value={`${s.visionScore ?? 0} (${perMin(s.visionScore)}/m)`} />
      <StatCell label="Gold" value={`${(s.goldEarned ?? 0).toLocaleString()} (${perMin(s.goldEarned)}/m)`} />
      <StatCell label="Damage" value={`${(s.damageDealtToChampions ?? 0).toLocaleString()}`} />
      <StatCell label="Wards placed" value={`${s.wardsPlaced ?? 0}`} />
      <StatCell label="Wards killed" value={`${s.wardsKilled ?? 0}`} />
      <StatCell label="Level" value={`${s.champLevel ?? 0}`} />
    </div>
  );
}

function MatchupTab({
  matchup,
  puuid,
  patch,
  latestVersion,
}: {
  matchup: Matchup | "error" | null;
  puuid: string;
  patch: string;
  latestVersion: string | null;
}) {
  if (matchup === null) {
    return (
      <div className="space-y-1.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-8 rounded-md animate-pulse" style={{ background: "rgba(255,255,255,0.03)" }} />
        ))}
      </div>
    );
  }
  if (matchup === "error") {
    return (
      <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
        Matchup unavailable for this match.
      </p>
    );
  }

  const byRole = (teamId: number) =>
    matchup.participants
      .filter((p) => p.teamId === teamId)
      .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));

  const team = (teamId: number, label: string, color: string) => (
    <div className="space-y-1.5">
      <p className="text-[10px] uppercase tracking-[0.14em]" style={{ color }}>{label}</p>
      {byRole(teamId).map((p) => (
        <div
          key={p.puuid}
          className="flex items-center gap-2 rounded-md px-2 py-1.5"
          style={p.puuid === puuid ? { background: "rgba(213,185,204,0.08)" } : undefined}
        >
          <ChampionIcon championName={p.championName} patch={patch} win={p.win} latestVersion={latestVersion} />
          <div className="min-w-0 flex-1">
            <p className="text-[12px] truncate" style={{ color: p.puuid === puuid ? "#d5b9cc" : "#d2d5d8" }}>
              {p.gameName}
            </p>
            <p className="text-[10px] font-mono" style={{ color: "rgba(190,197,204,0.35)" }}>
              {p.kills}/{p.deaths}/{p.assists}
            </p>
          </div>
          <div className="flex gap-0.5 shrink-0">
            {p.items.slice(0, 6).map((id, i) => (
              <ItemIcon key={`${id}-${i}`} itemId={id} patch={patch} latestVersion={latestVersion} size={18} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {team(100, "Blue Team", "#7ea6f2")}
      {team(200, "Red Team", "#f27e7e")}
    </div>
  );
}

type Tab = "build" | "stats" | "matchup";
const TABS: { id: Tab; label: string }[] = [
  { id: "build", label: "Build" },
  { id: "stats", label: "Stats" },
  { id: "matchup", label: "Matchup" },
];

/**
 * One match history row, shared by /me (own matches) and the public ranked
 * player page — the only difference between callers is `detailUrl` (which
 * endpoint backs Build/Matchup) and `credentials` (the private one needs the
 * session cookie). Build and Matchup are lazy: fetched only once their tab is
 * opened, and cached in state for the row's lifetime.
 */
export function MatchHistoryRow({
  match,
  puuid,
  detailUrl,
  credentials,
  ddragonVersion: latestVersion,
}: {
  match: MatchHistoryMatch;
  puuid: string;
  detailUrl: string;
  credentials?: RequestCredentials;
  ddragonVersion: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("build");
  const [build, setBuild] = useState<MatchBuild | null>(null);
  const [matchup, setMatchup] = useState<Matchup | "error" | null>(null);

  useEffect(() => {
    if (!open) return;

    if (tab === "build" && build === null) {
      fetch(detailUrl, { credentials })
        .then((r) => r.json())
        .then((data) => setBuild({ items: data.match?.items ?? [], itemEvents: data.match?.itemEvents ?? [] }))
        .catch(() => setBuild({ items: [], itemEvents: [] }));
    }

    if (tab === "matchup" && matchup === null) {
      fetch(`${detailUrl}/matchup`, { credentials })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data) => setMatchup(data.matchup))
        .catch(() => setMatchup("error"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  return (
    <div className="rounded-2xl border"
      style={{
        background: match.win ? "rgba(74,222,128,0.04)" : "rgba(248,113,113,0.04)",
        borderColor: match.win ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)",
        boxShadow: match.win ? "0 0 28px rgba(74,222,128,0.06)" : "0 0 28px rgba(248,113,113,0.06)",
      }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-4 px-5 py-3 text-left">
        <ChampionIcon championName={match.championName} patch={match.patch} win={match.win} latestVersion={latestVersion} />
        <div className="flex-1 min-w-0">
          <p className="text-[14px] truncate" style={{ color: "#d2d5d8" }}>
            {match.championName}
            {match.role && (
              <span className="ml-2 text-[11px] uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
                {ROLE_LABELS[match.role] ?? match.role.toLowerCase()}
              </span>
            )}
          </p>
          <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {QUEUE_LABELS[match.queueId] ?? `Queue ${match.queueId}`} · {formatMatchDuration(match.durationSec)} · patch{" "}
            {match.patch.split(".").slice(0, 2).join(".")}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[13px] font-mono" style={{ color: "#d2d5d8" }}>
            {match.kills}<span style={{ color: "rgba(210,213,216,0.25)" }}>/</span>
            <span style={{ color: "#d5b9cc" }}>{match.deaths}</span>
            <span style={{ color: "rgba(210,213,216,0.25)" }}>/</span>{match.assists}
          </p>
          <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {match.stats?.cs ?? 0} CS · {formatRelative(match.playedAt)}
          </p>
        </div>
        <RatingBadge rating={match.rating} />
        <svg viewBox="0 0 16 16" fill="none"
          className={`w-4 h-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          style={{ color: "rgba(190,197,204,0.4)" }}>
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div className="border-t px-5 py-3 space-y-3" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
          <div className="flex items-center gap-1.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className="text-[11px] px-3 py-1.5 rounded-lg border font-medium uppercase tracking-wide transition-all"
                style={
                  tab === t.id
                    ? { background: "rgba(213,185,204,0.08)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }
                    : { background: "transparent", borderColor: "rgba(255,255,255,0.06)", color: "rgba(190,197,204,0.35)" }
                }
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "build" && (
            build === null ? (
              <div className="flex gap-2">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="w-8 h-8 rounded-md animate-pulse" style={{ background: "rgba(255,255,255,0.03)" }} />
                ))}
              </div>
            ) : (
              <>
                <div>
                  <p className="text-[11px] uppercase tracking-[0.14em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
                    Final build
                  </p>
                  {build.items.length === 0 ? (
                    <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>No build data for this match.</p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      {build.items.map((id, i) => (
                        <ItemIcon key={`${id}-${i}`} itemId={id} patch={match.patch} latestVersion={latestVersion} size={40} />
                      ))}
                    </div>
                  )}
                </div>
                {build.itemEvents.length > 0 && (
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.14em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
                      Purchases
                    </p>
                    <PurchaseTimeline events={build.itemEvents} durationSec={match.durationSec} patch={match.patch} latestVersion={latestVersion} />
                  </div>
                )}
              </>
            )
          )}

          {tab === "stats" && <StatsTab match={match} />}

          {tab === "matchup" && (
            <MatchupTab matchup={matchup} puuid={puuid} patch={match.patch} latestVersion={latestVersion} />
          )}
        </div>
      )}
    </div>
  );
}
