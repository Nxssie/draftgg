import { useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { TierBadge } from "@/components/TierBadge";
import { ChampionIcon, useDdragonVersion } from "@/components/RiotIcons";
import { RatingBadge, type MatchHistoryMatch } from "@/components/MatchHistoryRow";
import { LiveGamePanel, type LiveGame, type LastMatchStats } from "@/components/LiveGamePanel";
import { formatRelative } from "@/lib/format";
import { PLATFORMS } from "@/lib/riot";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type AccountLookupResult = {
  puuid: string;
  account: { gameName: string; tagLine: string; platform: string; region: string; profileIconId: number | null };
  standings: {
    queue: string;
    label: string;
    tier: string;
    rank: string;
    leaguePoints: number;
    wins: number;
    losses: number;
  }[];
};

// Flat, non-expandable row — no Build/Stats/Matchup tabs (this feature never
// makes a second Riot call per match), unlike MatchHistoryRow.
function SearchMatchRow({ match, ddragonVersion }: { match: MatchHistoryMatch; ddragonVersion: string | null }) {
  return (
    <div
      className="flex items-center gap-4 rounded-2xl border px-5 py-3"
      style={{
        background: match.win ? "rgba(74,222,128,0.04)" : "rgba(248,113,113,0.04)",
        borderColor: match.win ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)",
      }}
    >
      <ChampionIcon championName={match.championName} patch={match.patch} win={match.win} latestVersion={ddragonVersion} />
      <div className="flex-1 min-w-0">
        <p className="truncate text-[14px] text-foreground">{match.championName}</p>
        <p className="text-label" style={{ color: match.win ? "#86efac" : "#fca5a5" }}>
          {match.win ? "Win" : "Loss"} · {formatRelative(match.playedAt)}
        </p>
      </div>
      <p className="text-ui font-mono text-foreground shrink-0">
        {match.kills}
        <span className="text-fg-glyph">/</span>
        <span className="text-primary">{match.deaths}</span>
        <span className="text-fg-glyph">/</span>
        {match.assists}
      </p>
      <RatingBadge rating={match.rating} />
    </div>
  );
}

export function RankedSearchPage() {
  const [gameName, setGameName] = useState("");
  const [tagLine, setTagLine] = useState("");
  const [platform, setPlatform] = useState("euw1");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAfterSec, setRetryAfterSec] = useState<number | null>(null);
  const [account, setAccount] = useState<AccountLookupResult | null>(null);
  const [matches, setMatches] = useState<MatchHistoryMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(false);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [liveGame, setLiveGame] = useState<LiveGame | null>(null);
  const [liveLastStats, setLiveLastStats] = useState<Record<string, LastMatchStats> | null>(null);
  const [liveGameLoading, setLiveGameLoading] = useState(false);
  const ddragonVersion = useDdragonVersion();

  // The live game for the resolved puuid, independent of the match list — a
  // failure here (or simply "not in a game", which Riot reports as null)
  // must never block the account + match history view.
  const loadLiveGame = (puuid: string, plat: string) => {
    setLiveGameLoading(true);
    setLiveGame(null);
    setLiveLastStats(null);
    const params = new URLSearchParams({ platform: plat, puuid });
    fetch(`/api/lookup/lol/live-game?${params}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) return;
        setLiveGame(data.liveGame ?? null);
        setLiveLastStats(data.lastStats ?? null);
      })
      .catch(() => {})
      .finally(() => setLiveGameLoading(false));
  };

  const loadMatches = (puuid: string, plat: string) => {
    setMatchesLoading(true);
    setMatchesError(null);
    const params = new URLSearchParams({ platform: plat, puuid });
    fetch(`/api/lookup/lol/matches?${params}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          setMatches([]);
          setMatchesError(data.error ?? "Failed to load matches");
          return;
        }
        setMatches(data.matches ?? []);
      })
      .catch(() => setMatchesError("Failed to load matches"))
      .finally(() => setMatchesLoading(false));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setRetryAfterSec(null);
    setAccount(null);
    setMatches([]);
    try {
      const params = new URLSearchParams({ platform, gameName, tagLine });
      const res = await fetch(`/api/lookup/lol/account?${params}`);
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 429) setRetryAfterSec(data.retryAfterSec ?? null);
        setError(data.error ?? "Lookup failed");
        return;
      }
      setAccount(data);
      loadMatches(data.puuid, platform);
      loadLiveGame(data.puuid, platform);
    } catch {
      setError("Lookup failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Ranked" title="Search Player" back={{ to: "/ranked", label: "Ranked" }} />

      <form onSubmit={submit} className="rounded-2xl border border-line bg-surface p-6 space-y-4">
        <p className="text-ui text-[rgba(190,197,204,0.45)]">
          Look up any Riot ID's current rank and recent matches, live from Riot — nothing is saved or tracked.
        </p>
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
              <SelectValue>{(value: string) => PLATFORMS.find((p) => p.id === value)?.label ?? value}</SelectValue>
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
            {submitting ? "Searching…" : "Search"}
          </Button>
        </div>
        {error && (
          <p className="text-meta text-destructive-foreground" role="alert">
            {error}
            {retryAfterSec ? ` — try again in ${retryAfterSec}s` : ""}
          </p>
        )}
      </form>

      {account && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface p-5">            <Avatar className="size-12 after:hidden">
              {account.account.profileIconId && ddragonVersion && (
                <AvatarImage
                  src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${account.account.profileIconId}.png`}
                  alt={account.account.gameName}
                  style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
                />
              )}
              <AvatarFallback className="border border-primary-line bg-primary-tint text-lg font-medium text-primary">
                {account.account.gameName.charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-semibold tracking-tight truncate text-foreground">
                {account.account.gameName}
                <span className="text-[rgba(210,213,216,0.3)]">#{account.account.tagLine}</span>
              </h2>
              <p className="mt-0.5 text-meta text-fg-muted">{account.account.platform.toUpperCase()}</p>
            </div>
            <div className="flex items-center gap-5 shrink-0">
              {account.standings.length === 0 ? (
                <p className="text-meta text-fg-subtle">Unranked this split</p>
              ) : (
                account.standings.map((s) => (
                  <div key={s.queue} className="flex flex-col items-center gap-1">
                    <TierBadge tier={s.tier} division={s.rank} leaguePoints={s.leaguePoints} />
                    <p className="text-label text-fg-subtle">{s.label}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {liveGame && <LiveGamePanel liveGame={liveGame} lastStats={liveLastStats} ddragonVersion={ddragonVersion} />}
          {liveGameLoading && (
            <Skeleton className="h-24 rounded-2xl bg-surface" />
          )}

          <div>
            <p className="eyebrow mb-3">Recent Matches</p>
            {matchesLoading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-16 rounded-2xl bg-surface" />
                ))}
              </div>
            ) : matchesError ? (
              <p className="text-ui text-fg-subtle">{matchesError}</p>
            ) : matches.length === 0 ? (
              <EmptyState>No recent matches found.</EmptyState>
            ) : (
              <div className="space-y-2">
                {matches.map((m) => (
                  <SearchMatchRow key={m.matchId} match={m} ddragonVersion={ddragonVersion} />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
