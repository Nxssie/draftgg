import { useState, useEffect, useCallback, useRef } from "react";
import { MatchHistoryRow, QUEUE_FILTER_OPTIONS, type MatchHistoryMatch, type QueueFilter } from "@/components/MatchHistoryRow";
import { MmrCard, type RankedSummary } from "@/components/MmrCard";
import { useDdragonVersion } from "@/components/RiotIcons";
import { formatRelative } from "@/lib/format";
import { PLATFORMS } from "@/lib/riot";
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
  const [matches, setMatches] = useState<PersonalMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [matchesHasMore, setMatchesHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [syncing, setSyncing] = useState<string | null>(null);
  const [rankedSummary, setRankedSummary] = useState<RankedSummary | null>(null);
  const [rankedSummaryLoading, setRankedSummaryLoading] = useState(true);
  const [rankedQueue, setRankedQueue] = useState<string | null>(null);
  const ddragonVersion = useDdragonVersion();

  const loadRankedSummary = useCallback((queue: string | null) => {
    setRankedSummaryLoading(true);
    const params = new URLSearchParams({ days: "30" });
    if (queue) params.set("queue", queue);
    fetch(`/api/me/ranked-summary?${params}`, { credentials: "include" })
      .then((r) => r.json())
      .then((data: RankedSummary) => {
        setRankedSummary(data);
        setRankedQueue(data.queue ?? null);
      })
      .catch(() => setRankedSummary(null))
      .finally(() => setRankedSummaryLoading(false));
  }, []);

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
    loadMatches();
    loadRankedSummary(rankedQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadMatches, loadRankedSummary]);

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

  const handleRankedQueueChange = (queue: string) => {
    setRankedQueue(queue);
    loadRankedSummary(queue);
  };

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

      {accounts.length > 0 && (
        <MmrCard data={rankedSummary} loading={rankedSummaryLoading} onQueueChange={handleRankedQueueChange} />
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
