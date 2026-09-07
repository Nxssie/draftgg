import { useState, useEffect, useCallback, useId, useRef } from "react";
import { MatchHistoryRow, QUEUE_FILTER_OPTIONS, type MatchHistoryMatch, type QueueFilter } from "@/components/MatchHistoryRow";
import { useDdragonVersion } from "@/components/RiotIcons";
import { formatRelative } from "@/lib/format";
import { PLATFORMS } from "@/lib/riot";
import { TIER_COLORS } from "@/lib/tiers";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

type LinkedAccount = {
  userId: string;
  gameId: string;
  platform: string;
  region: string;
  gameName: string;
  tagLine: string;
  puuid: string;
  lastSyncAt: number | null;
  linkedAt: number;
};

type PersonalMatch = MatchHistoryMatch & { puuid: string };

type EloHistoryPoint = {
  matchId: string;
  playedAt: number;
  season: string;
  ratingAfter: number;
  delta: number;
  mmrAfter: number;
  win: boolean;
};

type EloSeasonSummary = {
  season: string;
  startRating: number;
  finalRating: number;
  finalMmr: number;
  peak: number;
  games: number;
  wins: number;
  losses: number;
};

type LadderId = "normal" | "solo" | "flex";

/**
 * Switch order and copy. Mirrors LOL_ELO_LADDERS on the server; a ladder
 * the API didn't return is shown as an empty state rather than hidden, so
 * the same three options are always there to discover.
 */
const LADDER_OPTIONS: { id: LadderId; label: string; hint: string; empty: string }[] = [
  {
    id: "normal",
    label: "Normals",
    hint: "Normal Draft / Blind / Quickplay only — your real MMR is untouched.",
    empty: "No normal games tracked yet.",
  },
  {
    id: "solo",
    label: "Solo/Duo",
    hint: "Starts from your real Solo/Duo rank when first tracked, then moves on results alone (no Riot LP involved) — compare it against your real rank to see whether the ladder is treating you fairly.",
    empty: "No Solo/Duo games tracked yet.",
  },
  {
    id: "flex",
    label: "Flex",
    hint: "Starts from your real Flex rank when first tracked, then moves on results alone. Five-stack results say less about you than Solo/Duo does.",
    empty: "No Flex games tracked yet.",
  },
];

type EloLadder = {
  puuid: string;
  gameName: string;
  tagLine: string;
  platform: string;
  /** "normal", "solo" or "flex"; each is an independent series. */
  ladder: LadderId;
  ladderLabel: string;
  season: string;
  rating: number;
  mmr: number;
  tier: string;
  peak: number;
  streak: { type: "W" | "L"; count: number };
  games: number;
  wins: number;
  losses: number;
  history: EloHistoryPoint[];
  seasons: EloSeasonSummary[];
};

/** Rating (solid) vs the hidden MMR it chases (dashed), newest on the right. */
function EloSparkline({ history }: { history: EloHistoryPoint[] }) {
  const gradientId = useId().replace(/:/g, "");
  if (history.length < 2) return null;

  // Both lines share one domain so their vertical relationship stays truthful.
  const values = history.flatMap((h) => [h.ratingAfter, h.mmrAfter]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const W = 240;
  const H = 56;
  const PAD = 4;
  // Horizontal inset: keeps the endpoint dot (rendered in HTML, see below)
  // from clipping at the container edges.
  const INSET = 6;
  const x = (i: number) => INSET + (i / (history.length - 1)) * (W - INSET * 2);
  const y = (v: number) => H - PAD - ((v - min) / span) * (H - PAD * 2);
  const ratingPts = history.map((h, i) => `${x(i)},${y(h.ratingAfter)}`);
  const ratingLine = ratingPts.join(" ");
  const mmrLine = history.map((h, i) => `${x(i)},${y(h.mmrAfter)}`).join(" ");
  const area = `${ratingLine} ${x(history.length - 1)},${H - 1} ${x(0)},${H - 1}`;
  const last = history.at(-1)!;
  const lastXpct = (x(history.length - 1) / W) * 100;
  const lastYpct = (y(last.ratingAfter) / H) * 100;

  return (
    <div className="relative h-16 w-full text-secondary">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon points={area} fill={`url(#${gradientId})`} stroke="none" />
        <polyline
          points={mmrLine}
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="3 3"
          opacity="0.5"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={ratingLine}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* Endpoint marker as HTML: an SVG circle would stretch into an ellipse
          under preserveAspectRatio="none", since only the x axis scales. */}
      <span
        className="absolute block h-2 w-2 rounded-full bg-current"
        style={{
          left: `${lastXpct}%`,
          top: `${lastYpct}%`,
          transform: "translate(-50%, -50%)",
          boxShadow: "0 0 0 3px rgba(191,208,202,0.2)",
        }}
      />
    </div>
  );
}

function EloLadderCard({ account, ladders }: { account: { puuid: string; gameName: string; tagLine: string }; ladders: EloLadder[] }) {
  // Until the user picks one, follow the first ladder that has games — derived
  // rather than stored, because ladders arrive after the accounts do.
  const [picked, setPicked] = useState<LadderId | null>(null);
  const selected: LadderId = picked ?? ladders[0]?.ladder ?? "normal";
  const option = LADDER_OPTIONS.find((o) => o.id === selected) ?? LADDER_OPTIONS[0];
  const ladder = ladders.find((l) => l.ladder === selected);

  const switcher = (
    <ToggleGroup
      value={[selected]}
      onValueChange={(v) => {
        if (v[0]) setPicked(v[0] as LadderId);
      }}
      size="sm"
      aria-label="Personal ladder"
    >
      {LADDER_OPTIONS.map((o) => {
        const has = ladders.some((l) => l.ladder === o.id);
        return (
          <ToggleGroupItem
            key={o.id}
            value={o.id}
            className={`rounded-lg bg-transparent border-white/[0.06] ${has ? "" : "opacity-50"}`}
            title={has ? undefined : o.empty}
          >
            {o.label}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );

  if (!ladder) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="eyebrow">
            Personal Ladder · {account.gameName}#{account.tagLine}
          </p>
          {switcher}
        </div>
        <p className="mt-4 text-[13px] text-fg-subtle">{option.empty}</p>
        <p className="mt-2 text-[11px] text-fg-faint">{option.hint}</p>
      </div>
    );
  }

  const tierColor = TIER_COLORS[ladder.tier.toUpperCase()] ?? "rgba(190,197,204,0.5)";
  const winRate = ladder.games > 0 ? Math.round((ladder.wins / ladder.games) * 100) : 0;
  const pastSeasons = ladder.seasons.filter((s) => s.season !== ladder.season);

  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow">
          Personal Ladder · {account.gameName}#{account.tagLine} · Season {ladder.season}
        </p>
        {switcher}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <span className="text-[28px] font-mono font-semibold leading-none text-foreground">
            {Math.round(ladder.rating)}
          </span>
          <span className="text-[13px] font-semibold uppercase tracking-wide" style={{ color: tierColor }}>
            {ladder.tier}
          </span>
          <span
            className="text-[13px] font-mono"
            title="Hidden MMR — the visible rating chases it, like real ranked LP"
          >
            <span className="text-fg-subtle">mmr</span> {Math.round(ladder.mmr)}
          </span>
        </div>
        <div className="text-right">
          <p className="text-label text-fg-subtle">
            {ladder.wins}W {ladder.losses}L · {winRate}%
          </p>
          <p className="mt-0.5 text-label font-mono text-fg-faint">
            peak {Math.round(ladder.peak)}
            {ladder.streak.count > 1 && (
              <span style={{ color: ladder.streak.type === "W" ? "#4ade80" : "#f87171" }}>
                {" "}
                · {ladder.streak.type}
                {ladder.streak.count}
              </span>
            )}
          </p>
        </div>
      </div>
      <div className="mt-4">
        <EloSparkline history={ladder.history} />
      </div>
      <p className="mt-2 text-[11px] text-fg-faint">
        Solid: rating · dashed: MMR — {option.hint} Each season starts from a soft reset of your final MMR, so a
        good last season means a higher start.
      </p>
      {pastSeasons.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          {pastSeasons.map((s) => (
            <div key={s.season} className="rounded-lg border border-line bg-secondary-tint px-2.5 py-1.5">
              <p className="text-[11px] font-semibold text-foreground">Season {s.season}</p>
              <p className="mt-0.5 text-[10px] font-mono text-fg-subtle">
                {Math.round(s.finalRating)} · peak {Math.round(s.peak)} · {s.wins}W {s.losses}L
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const MATCHES_PAGE_SIZE = 20;

function LinkAccountForm({ onLinked }: { onLinked: () => void }) {
  const [gameName, setGameName] = useState("");
  const [tagLine, setTagLine] = useState("");
  const [platform, setPlatform] = useState("euw1");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/me/game-accounts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameName, tagLine, platform }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to link account");
        return;
      }
      onLinked();
    } catch {
      setError("Failed to link account");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-line bg-surface p-6 space-y-4">
      <p className="text-ui text-[rgba(190,197,204,0.45)]">Link your Riot ID to track your solo queue matches.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={gameName}
          onChange={(e) => setGameName(e.target.value)}
          placeholder="Game name"
          required
          className="w-44"
        />
        <span className="text-[15px] text-fg-glyph">#</span>
        <Input
          value={tagLine}
          onChange={(e) => setTagLine(e.target.value)}
          placeholder="Tag"
          required
          className="w-24"
        />
        <Select value={platform} onValueChange={(v) => v && setPlatform(v)}>
          <SelectTrigger>
            <SelectValue>
              {(value: string) => PLATFORMS.find((p) => p.id === value)?.label ?? value}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PLATFORMS.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" disabled={submitting}>
          {submitting ? "Linking…" : "Link account"}
        </Button>
      </div>
      {error && (
        <p className="text-meta text-destructive-foreground" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function MePage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [ladders, setLadders] = useState<EloLadder[]>([]);
  const [matches, setMatches] = useState<PersonalMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesHasMore, setMatchesHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [syncing, setSyncing] = useState<string | null>(null);
  const ddragonVersion = useDdragonVersion();

  const matchesUrl = (offset: number) => {
    const params = new URLSearchParams({ limit: String(MATCHES_PAGE_SIZE), offset: String(offset) });
    if (queueFilter !== "all") params.set("queueId", String(queueFilter));
    return `/api/me/matches?${params}`;
  };

  const loadMatches = useCallback(() => {
    setMatchesLoading(true);
    fetch(matchesUrl(0), { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        setMatches(data.matches ?? []);
        setMatchesHasMore(Boolean(data.hasMore));
      })
      .catch(() => {})
      .finally(() => setMatchesLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueFilter]);

  const load = useCallback(() => {
    fetch("/api/me/game-accounts", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setAccounts(data.accounts ?? []))
      .catch(() => {});
    fetch("/api/me/elo", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setLadders(data.ladders ?? []))
      .catch(() => {});
    loadMatches();
  }, [loadMatches]);

  const loadMoreMatches = useCallback(() => {
    setLoadingMore(true);
    fetch(matchesUrl(matches.length), { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        setMatches((prev) => [...prev, ...(data.matches ?? [])]);
        setMatchesHasMore(Boolean(data.hasMore));
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches.length, queueFilter]);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        setLoggedIn(Boolean(data.user));
        if (data.user) load();
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refetch page 1 whenever the queue filter changes (skip the very first
  // render — the auth effect above already triggers the initial load).
  const isFirstFilterRender = useRef(true);
  useEffect(() => {
    if (isFirstFilterRender.current) {
      isFirstFilterRender.current = false;
      return;
    }
    if (loggedIn) loadMatches();
  }, [queueFilter, loggedIn, loadMatches]);

  const triggerSync = async (platform: string) => {
    setSyncing(platform);
    try {
      await fetch(`/api/me/game-accounts/${platform}/sync`, {
        method: "POST",
        credentials: "include",
      });
      // The worker needs a moment to fetch and store; poll once after a delay.
      setTimeout(load, 20_000);
    } finally {
      setSyncing(null);
    }
  };

  if (!authChecked) {
    return <Skeleton className="h-40 rounded-2xl bg-surface" />;
  }

  if (!loggedIn) {
    return <EmptyState>Sign in with Discord to track your solo queue matches.</EmptyState>;
  }

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Solo Queue" title="My Matches" />

      {/* Personal ELO ladders: one card per linked account, switchable between normals / solo / flex */}
      {accounts.map((a) => (
        <EloLadderCard key={a.puuid} account={a} ladders={ladders.filter((l) => l.puuid === a.puuid)} />
      ))}

      {/* Linked accounts */}
      {accounts.length > 0 && (
        <div className="space-y-2">
          {accounts.map((a) => (
            <div
              key={`${a.gameId}-${a.platform}`}
              className="flex items-center justify-between rounded-2xl border border-line bg-surface px-5 py-3.5"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-secondary-line bg-secondary-tint">
                  <span className="text-[11px] font-semibold uppercase text-secondary">
                    {a.gameName[0]?.toUpperCase()}
                  </span>
                </div>
                <div>
                  <p className="text-[14px] text-foreground">
                    {a.gameName}
                    <span className="text-[rgba(210,213,216,0.3)]">#{a.tagLine}</span>
                  </p>
                  <p className="text-label uppercase tracking-wide text-fg-subtle">
                    {PLATFORMS.find((p) => p.id === a.platform)?.label ?? a.platform}
                    {a.lastSyncAt ? ` · synced ${formatRelative(a.lastSyncAt)}` : " · first sync pending"}
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => triggerSync(a.platform)}
                disabled={syncing === a.platform}
              >
                {syncing === a.platform ? "Queued…" : "Sync now"}
              </Button>
            </div>
          ))}
        </div>
      )}

      <LinkAccountForm onLinked={load} />

      {/* Match history */}
      <div className="flex items-center justify-between">
        <p className="eyebrow">Match History</p>
        <ToggleGroup
          value={[String(queueFilter)]}
          onValueChange={(v) => {
            const next = v[0];
            if (next) setQueueFilter(next === "all" ? "all" : (Number(next) as QueueFilter));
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
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-14 rounded-2xl bg-surface" />
          ))}
        </div>
      ) : accounts.length > 0 && matches.length === 0 ? (
        <EmptyState>
          {queueFilter === "all"
            ? "No matches synced yet — the first sync runs within a few minutes of linking."
            : "No matches in this queue yet."}
        </EmptyState>
      ) : matches.length > 0 ? (
        <div>
          <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
            {matches.map((m) => (
              <MatchHistoryRow
                key={m.matchId}
                match={m}
                puuid={m.puuid}
                detailUrl={`/api/me/matches/${m.matchId}`}
                credentials="include"
                ddragonVersion={ddragonVersion}
              />
            ))}
          </div>
          {matchesHasMore && (
            <div className="flex justify-center pt-3">
              <Button
                variant="muted"
                size="xs"
                className="px-4 py-2 text-[rgba(190,197,204,0.5)]"
                onClick={loadMoreMatches}
                disabled={loadingMore}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
