import { useState, useEffect, useCallback, useRef } from "react";
import { MatchHistoryRow, QUEUE_FILTER_OPTIONS, type MatchHistoryMatch, type QueueFilter } from "../components/MatchHistoryRow";
import { useDdragonVersion } from "../components/RiotIcons";
import { formatRelative } from "./RankedPage";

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

const PLATFORMS = [
  { id: "euw1", label: "EUW" },
  { id: "eun1", label: "EUNE" },
  { id: "na1", label: "NA" },
  { id: "kr", label: "KR" },
  { id: "br1", label: "BR" },
  { id: "la1", label: "LAN" },
  { id: "la2", label: "LAS" },
  { id: "jp1", label: "JP" },
  { id: "oc1", label: "OCE" },
  { id: "tr1", label: "TR" },
  { id: "ru", label: "RU" },
];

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

  const inputStyle = {
    background: "rgba(255,255,255,0.03)",
    borderColor: "rgba(255,255,255,0.08)",
    color: "#d2d5d8",
  } as const;

  return (
    <form onSubmit={submit} className="rounded-2xl border p-6 space-y-4"
      style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
      <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.45)" }}>
        Link your Riot ID to track your solo queue matches.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={gameName}
          onChange={(e) => setGameName(e.target.value)}
          placeholder="Game name"
          required
          className="px-3.5 py-2 rounded-lg border text-[13px] outline-none w-44"
          style={inputStyle}
        />
        <span className="text-[15px]" style={{ color: "rgba(210,213,216,0.25)" }}>#</span>
        <input
          value={tagLine}
          onChange={(e) => setTagLine(e.target.value)}
          placeholder="Tag"
          required
          className="px-3.5 py-2 rounded-lg border text-[13px] outline-none w-24"
          style={inputStyle}
        />
        <select
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          className="px-3.5 py-2 rounded-lg border text-[13px] outline-none"
          style={inputStyle}
        >
          {PLATFORMS.map((p) => (
            <option key={p.id} value={p.id} style={{ background: "#0b0d0f" }}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={submitting}
          className="text-[13px] px-4 py-2 rounded-lg border transition-all disabled:opacity-40"
          style={{
            background: "rgba(213,185,204,0.08)",
            borderColor: "rgba(213,185,204,0.2)",
            color: "#d5b9cc",
          }}
        >
          {submitting ? "Linking…" : "Link account"}
        </button>
      </div>
      {error && <p className="text-[12px]" style={{ color: "#d5b9cc" }}>{error}</p>}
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
    return <div className="h-40 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />;
  }

  if (!loggedIn) {
    return (
      <div className="rounded-2xl p-10 text-center border"
        style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
          Sign in with Discord to track your solo queue matches.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b pb-6" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
          Solo Queue
        </p>
        <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight" style={{ color: "#d2d5d8" }}>
          My Matches
        </h1>
      </div>

      {/* Linked accounts */}
      {accounts.length > 0 && (
        <div className="space-y-2">
          {accounts.map((a) => (
            <div key={`${a.gameId}-${a.platform}`}
              className="flex items-center justify-between rounded-2xl px-5 py-3.5 border"
              style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center border"
                  style={{ background: "rgba(191,208,202,0.08)", borderColor: "rgba(191,208,202,0.2)" }}>
                  <span className="text-[11px] font-semibold uppercase" style={{ color: "#bfd0ca" }}>
                    {a.gameName[0]?.toUpperCase()}
                  </span>
                </div>
                <div>
                  <p className="text-[14px]" style={{ color: "#d2d5d8" }}>
                    {a.gameName}
                    <span style={{ color: "rgba(210,213,216,0.3)" }}>#{a.tagLine}</span>
                  </p>
                  <p className="text-[11px] uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
                    {PLATFORMS.find((p) => p.id === a.platform)?.label ?? a.platform}
                    {a.lastSyncAt
                      ? ` · synced ${formatRelative(a.lastSyncAt)}`
                      : " · first sync pending"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => triggerSync(a.platform)}
                disabled={syncing === a.platform}
                className="text-[12px] px-3 py-1.5 rounded-lg border transition-all disabled:opacity-40"
                style={{
                  background: "rgba(191,208,202,0.06)",
                  borderColor: "rgba(191,208,202,0.18)",
                  color: "#bfd0ca",
                }}
              >
                {syncing === a.platform ? "Queued…" : "Sync now"}
              </button>
            </div>
          ))}
        </div>
      )}

      <LinkAccountForm onLinked={load} />

      {/* Match history */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "rgba(190,197,204,0.28)" }}>
          Match History
        </p>
        <div className="flex items-center gap-1.5">
          {QUEUE_FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              onClick={() => setQueueFilter(opt.id)}
              className="text-[12px] px-3 py-1.5 rounded-lg border transition-all"
              style={
                queueFilter === opt.id
                  ? { background: "rgba(213,185,204,0.08)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }
                  : { background: "transparent", borderColor: "rgba(255,255,255,0.06)", color: "rgba(190,197,204,0.35)" }
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {matchesLoading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
          ))}
        </div>
      ) : accounts.length > 0 && matches.length === 0 ? (
        <div className="rounded-2xl p-10 text-center border"
          style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
          <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {queueFilter === "all"
              ? "No matches synced yet — the first sync runs within a few minutes of linking."
              : "No matches in this queue yet."}
          </p>
        </div>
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
              <button
                onClick={loadMoreMatches}
                disabled={loadingMore}
                className="text-[12px] px-4 py-2 rounded-lg border transition-all disabled:opacity-40"
                style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.08)", color: "rgba(190,197,204,0.5)" }}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
