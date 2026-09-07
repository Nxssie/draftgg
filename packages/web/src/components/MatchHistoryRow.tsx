import { useEffect, useState } from "react";
import { ChampionIcon, ItemIcon } from "./RiotIcons";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Skeleton } from "@/components/ui/skeleton";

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
  /** Personal ELO ladder movement (normals or solo queue ladder); absent for other queues. */
  eloAfter?: number | null;
  eloDelta?: number | null;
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
            <svg viewBox="0 0 16 16" fill="none" className="w-5 h-5 shrink-0 text-fg-subtle">
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <div className="flex flex-col items-center gap-1.5 py-1">
            <div className="flex flex-wrap justify-center gap-1" style={{ maxWidth: 116 }}>
              {trip.itemIds.map((id, j) => (
                <ItemIcon key={`${id}-${j}`} itemId={id} patch={patch} latestVersion={latestVersion} size={34} />
              ))}
            </div>
            <span className="text-[12px] font-mono leading-none text-fg-label">{Math.round(trip.t / 60)} min</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function RatingBadge({ rating }: { rating: number | null }) {  if (rating === null) return null;

  const [color, background, borderColor] =
    rating >= 8
      ? ["#f2f1ec", "rgba(242,241,236,0.1)", "rgba(242,241,236,0.25)"]
      : rating >= 6.5
        ? ["#bfd0ca", "rgba(191,208,202,0.1)", "rgba(191,208,202,0.25)"]
        : rating >= 4.5
          ? ["rgba(210,213,216,0.65)", "rgba(210,213,216,0.05)", "rgba(210,213,216,0.14)"]
          : ["#d5b9cc", "rgba(213,185,204,0.1)", "rgba(213,185,204,0.25)"];

  return (
    <div className="shrink-0 rounded-lg border px-1.5 py-1 text-center sm:px-2.5" style={{ background, borderColor }}>
      <p className="text-ui font-mono font-semibold leading-none" style={{ color }}>
        {rating.toFixed(2)}
      </p>
      <p className="mt-0.5 hidden text-[9px] uppercase tracking-wide text-fg-subtle sm:block">Rating</p>
    </div>
  );
}

/** Same colors the row frame uses for wins/losses. */
const ELO_WIN_COLOR = "#4ade80";
const ELO_LOSS_COLOR = "#f87171";

export function EloDeltaBadge({ delta, ratingAfter }: { delta: number | null; ratingAfter: number | null }) {
  if (delta === null || ratingAfter === null) return null;
  const color = delta >= 0 ? ELO_WIN_COLOR : ELO_LOSS_COLOR;

  return (
    <div
      className="shrink-0 rounded-lg border px-1.5 py-1 text-center sm:px-2.5"
      style={{
        background: delta >= 0 ? "rgba(74,222,128,0.08)" : "rgba(248,113,113,0.08)",
        borderColor: delta >= 0 ? "rgba(74,222,128,0.25)" : "rgba(248,113,113,0.25)",
      }}
    >
      <p className="text-ui font-mono font-semibold leading-none" style={{ color }}>
        {delta >= 0 ? "+" : ""}
        {delta}
      </p>
      <p className="mt-0.5 hidden text-[9px] font-mono text-fg-subtle sm:block">{Math.round(ratingAfter)} elo</p>
    </div>
  );
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2">
      <p className="text-[9px] uppercase tracking-[0.12em] text-fg-faint">{label}</p>
      <p className="mt-0.5 text-[14px] font-mono text-foreground">{value}</p>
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
          <Skeleton key={i} className="h-8 rounded-md bg-muted" />
        ))}
      </div>
    );
  }
  if (matchup === "error") {
    return <p className="text-ui text-fg-subtle">Matchup unavailable for this match.</p>;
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
          className={cn("flex items-center gap-2 rounded-md px-2 py-1.5", p.puuid === puuid && "bg-primary-tint")}
        >
          <ChampionIcon championName={p.championName} patch={patch} win={p.win} latestVersion={latestVersion} />
          <div className="min-w-0 flex-1">
            <p className={cn("text-[12px] truncate", p.puuid === puuid ? "text-primary" : "text-foreground")}>
              {p.gameName}
            </p>
            <p className="text-[10px] font-mono text-fg-muted">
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
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={
        <div
          className="rounded-2xl border"
          style={{
            background: match.win ? "rgba(74,222,128,0.04)" : "rgba(248,113,113,0.04)",
            borderColor: match.win ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)",
            boxShadow: match.win ? "0 0 28px rgba(74,222,128,0.06)" : "0 0 28px rgba(248,113,113,0.06)",
          }}
        />
      }
    >
      <CollapsibleTrigger className="group flex w-full items-center gap-4 px-5 py-3 text-left">
        <ChampionIcon championName={match.championName} patch={match.patch} win={match.win} latestVersion={latestVersion} />
        <div className="flex-1 min-w-0">
          <p className="overflow-hidden text-[14px] text-foreground">
            {match.championName}
            {match.role && (
              <span className="ml-2 text-[11px] uppercase tracking-wide text-fg-subtle">
                {ROLE_LABELS[match.role] ?? match.role.toLowerCase()}
              </span>
            )}
          </p>
          <p className="truncate text-label text-fg-subtle">
            {QUEUE_LABELS[match.queueId] ?? `Queue ${match.queueId}`} · {formatMatchDuration(match.durationSec)} · patch{" "}
            {match.patch.split(".").slice(0, 2).join(".")}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-ui font-mono text-foreground">
            {match.kills}
            <span className="text-fg-glyph">/</span>
            <span className="text-primary">{match.deaths}</span>
            <span className="text-fg-glyph">/</span>
            {match.assists}
          </p>
          <p className="text-label text-fg-subtle">
            {match.stats?.cs ?? 0} CS · {formatRelative(match.playedAt)}
          </p>
        </div>
        <EloDeltaBadge delta={match.eloDelta ?? null} ratingAfter={match.eloAfter ?? null} />
        <RatingBadge rating={match.rating} />
        <svg
          viewBox="0 0 16 16"
          fill="none"
          className="w-4 h-4 shrink-0 text-fg-label transition-transform group-data-[panel-open]:rotate-180"
        >
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="border-t border-line px-5 py-3 space-y-3">
          <ToggleGroup value={[tab]} onValueChange={(v) => v[0] && setTab(v[0] as Tab)} size="sm">
            {TABS.map((t) => (
              <ToggleGroupItem
                key={t.id}
                value={t.id}
                className="rounded-lg bg-transparent border-white/[0.06] text-label font-medium uppercase"
              >
                {t.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          {tab === "build" && (
            build === null ? (
              <div className="flex gap-2">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="w-8 h-8 rounded-md bg-muted" />
                ))}
              </div>
            ) : (
              <>
                <div>
                  <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-fg-faint">Final build</p>
                  {build.items.length === 0 ? (
                    <p className="text-ui text-fg-subtle">No build data for this match.</p>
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
                    <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-fg-faint">Purchases</p>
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
      </CollapsibleContent>
    </Collapsible>
  );
}
