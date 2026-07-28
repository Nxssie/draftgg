import { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";

type Entry = {
  userId: string;
  rank: number;
  totalPoints: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

type Matchday = {
  id: string;
  gameweekNumber: number;
  status: string;
  lockAt: number;
  splitSlug: string;
};

const rankColor: Record<number, string> = { 1: "#f2f1ec", 2: "#d2d5d8", 3: "#bec5cc" };

export function LeaderboardPage() {
  const { leagueId } = useParams<{ leagueId: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [leagueName, setLeagueName] = useState("");
  const [gameId, setGameId] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [activeMatchdayId, setActiveMatchdayId] = useState<string | null>(null);
  const [matchdays, setMatchdays] = useState<Matchday[]>([]);
  const [selectedMatchdayId, setSelectedMatchdayId] = useState<string>("");
  const [isOwner, setIsOwner] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    if (!leagueId) return;

    async function load() {
      const [leagueData, lbData, meData] = await Promise.all([
        fetch(`/api/leagues/${leagueId}`, { credentials: "include" }).then((r) => r.json()),
        fetch(`/api/leaderboard/${leagueId}`, { credentials: "include" }).then((r) => r.json()),
        fetch("/api/auth/me", { credentials: "include" }).then((r) => r.json()),
      ]);

      const gId: string | null = leagueData.league?.gameId ?? null;
      const competitiveLeagueId: string | null = leagueData.league?.leagueId ?? null;
      setLeagueName(leagueData.league?.name ?? "League");
      setGameId(gId);
      setEntries(lbData.entries ?? []);
      setSelectedMatchdayId("");
      setIsOwner(Boolean(meData.user?.id) && leagueData.league?.createdBy === meData.user?.id);

      if (gId && competitiveLeagueId) {
        const [mdData, allMdData] = await Promise.all([
          fetch(`/api/games/${gId}/matchdays/active?leagueId=${competitiveLeagueId}`, {
            credentials: "include",
          }).then((r) => r.json()),
          fetch(`/api/games/${gId}/matchdays?leagueId=${competitiveLeagueId}`, {
            credentials: "include",
          }).then((r) => r.json()),
        ]);
        setActiveMatchdayId(mdData.matchday?.id ?? null);
        setMatchdays(
          (allMdData.matchdays ?? []).filter(
            (md: Matchday) =>
              md.status === "finalized" ||
              md.status === "settling" ||
              md.status === "live" ||
              md.status === "locked" ||
              md.status === "open",
          ),
        );
      }

      setLoading(false);
    }

    load().catch((err) => { console.error(err); setLoading(false); });
  }, [leagueId]);

  async function handleDelete() {
    if (deleting || deleteConfirmText !== leagueName) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/leagues/${leagueId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        setDeleteError(data.error ?? "Failed to delete league");
        setDeleting(false);
        return;
      }
      navigate("/leagues");
    } catch {
      setDeleteError("Network error");
      setDeleting(false);
    }
  }

  async function switchMatchday(matchdayId: string) {
    setSelectedMatchdayId(matchdayId);
    setLoading(true);
    try {
      const res = await fetch(
        `/api/leaderboard/${leagueId}${matchdayId ? `?matchdayId=${matchdayId}` : ""}`,
        { credentials: "include" },
      );
      const data = await res.json();
      setEntries(data.entries ?? []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  const selectedMatchday = matchdays.find((m) => m.id === selectedMatchdayId);
  const label = selectedMatchday
    ? `${selectedMatchday.splitSlug} · Gameweek ${selectedMatchday.gameweekNumber}`
    : "Overall · All Gameweeks";

  const splitGroups = [...new Map(matchdays.map((md) => [md.splitSlug, true])).keys()].map(
    (splitSlug) => ({
      splitSlug,
      matchdays: matchdays
        .filter((md) => md.splitSlug === splitSlug)
        .sort((a, b) => a.gameweekNumber - b.gameweekNumber),
    }),
  );

  return (
    <div className="space-y-10">
      {/* Header */}
      <div
        className="flex items-end justify-between border-b pb-6"
        style={{ borderColor: "rgba(255,255,255,0.055)" }}
      >
        <div>
          <Link
            to="/leagues"
            className="text-[12px] transition-colors"
            style={{ color: "rgba(190,197,204,0.3)" }}
          >
            ← Leagues
          </Link>
          <h1
            className="text-2xl xl:text-3xl font-semibold tracking-tight mt-2"
            style={{ color: "#d2d5d8" }}
          >
            {loading && !leagueName ? "Leaderboard" : leagueName}
          </h1>
          <p className="text-[12px] mt-0.5" style={{ color: "rgba(190,197,204,0.35)" }}>
            {label}
          </p>
        </div>

        {activeMatchdayId ? (
          <Link
            to={`/leagues/${leagueId}/lineup/${activeMatchdayId}`}
            className="px-4 py-2 rounded-xl text-[13px] border transition-all"
            style={{
              background: "rgba(213,185,204,0.08)",
              borderColor: "rgba(213,185,204,0.2)",
              color: "#d5b9cc",
            }}
          >
            Build Lineup
          </Link>
        ) : !loading ? (
          <span className="text-[12px]" style={{ color: "rgba(190,197,204,0.25)" }}>
            No active matchday
          </span>
        ) : null}
      </div>

      {/* Gameweek picker — grouped by split so GW numbers don't collide across splits */}
      {matchdays.length > 0 && (
        <div className="space-y-3">
          <button
            onClick={() => switchMatchday("")}
            className="px-3 py-1.5 rounded-xl text-[12px] border transition-all"
            style={
              selectedMatchdayId === ""
                ? { background: "rgba(191,208,202,0.1)", borderColor: "rgba(191,208,202,0.25)", color: "#bfd0ca" }
                : { background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.06)", color: "rgba(190,197,204,0.35)" }
            }
          >
            Overall
          </button>
          {splitGroups.map((group) => (
            <div key={group.splitSlug}>
              <p
                className="text-[10px] uppercase tracking-[0.15em] mb-1.5"
                style={{ color: "rgba(190,197,204,0.25)" }}
              >
                {group.splitSlug}
              </p>
              <div className="flex flex-wrap gap-2">
                {group.matchdays.map((md) => (
                  <button
                    key={md.id}
                    onClick={() => switchMatchday(md.id)}
                    className="px-3 py-1.5 rounded-xl text-[12px] border transition-all"
                    style={
                      selectedMatchdayId === md.id
                        ? { background: "rgba(191,208,202,0.1)", borderColor: "rgba(191,208,202,0.25)", color: "#bfd0ca" }
                        : { background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.06)", color: "rgba(190,197,204,0.35)" }
                    }
                  >
                    GW{md.gameweekNumber}
                    {md.status !== "finalized" && (
                      <span className="ml-1.5 text-[10px]" style={{ color: "rgba(213,185,204,0.45)" }}>
                        ●
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      <div
        className="rounded-2xl border overflow-hidden"
        style={{ background: "rgba(255,255,255,0.015)", borderColor: "rgba(255,255,255,0.055)" }}
      >
        <div
          className="grid grid-cols-[48px_1fr_96px] border-b"
          style={{ borderColor: "rgba(255,255,255,0.05)" }}
        >
          <div className="px-5 py-3 text-[10px] uppercase tracking-[0.15em]" style={{ color: "rgba(190,197,204,0.25)" }}>#</div>
          <div className="px-4 py-3 text-[10px] uppercase tracking-[0.15em]" style={{ color: "rgba(190,197,204,0.25)" }}>Player</div>
          <div className="px-5 py-3 text-[10px] uppercase tracking-[0.15em] text-right" style={{ color: "rgba(190,197,204,0.25)" }}>Pts</div>
        </div>

        {loading ? (
          [...Array(5)].map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-[48px_1fr_96px] items-center"
              style={{ borderBottom: i < 4 ? "1px solid rgba(255,255,255,0.04)" : "none" }}
            >
              <div className="px-5 py-4">
                <div className="h-3 w-5 rounded animate-pulse" style={{ background: "rgba(255,255,255,0.06)" }} />
              </div>
              <div className="px-4 py-4 flex items-center gap-3">
                <div className="w-7 h-7 rounded-full animate-pulse" style={{ background: "rgba(255,255,255,0.06)" }} />
                <div className="h-3 w-24 rounded animate-pulse" style={{ background: "rgba(255,255,255,0.06)" }} />
              </div>
              <div className="px-5 py-4 flex justify-end">
                <div className="h-3 w-10 rounded animate-pulse" style={{ background: "rgba(255,255,255,0.06)" }} />
              </div>
            </div>
          ))
        ) : entries.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
              No scores yet — build your lineup for the active matchday.
            </p>
          </div>
        ) : (
          entries.map((entry, i) => (
            <div
              key={entry.userId}
              className="grid grid-cols-[48px_1fr_96px] items-center"
              style={{ borderBottom: i < entries.length - 1 ? "1px solid rgba(255,255,255,0.04)" : "none" }}
            >
              <div
                className="px-5 py-4 text-[13px] font-mono font-medium"
                style={{ color: rankColor[entry.rank] ?? "rgba(190,197,204,0.25)" }}
              >
                {String(entry.rank).padStart(2, "0")}
              </div>
              <div className="px-4 py-4 flex items-center gap-3">
                {entry.avatarUrl ? (
                  <img
                    src={entry.avatarUrl}
                    alt={entry.username}
                    className="w-7 h-7 rounded-full"
                    style={{ outline: "1px solid rgba(255,255,255,0.06)" }}
                  />
                ) : (
                  <div
                    className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-medium border"
                    style={{ background: "rgba(255,255,255,0.04)", borderColor: "rgba(255,255,255,0.07)", color: "#bec5cc" }}
                  >
                    {(entry.displayName || entry.username)[0]?.toUpperCase()}
                  </div>
                )}
                <span className="text-[13px]" style={{ color: "#bec5cc" }}>
                  {entry.displayName || entry.username}
                </span>
              </div>
              <div className="px-5 py-4 text-right">
                <span
                  className="text-[13px] font-mono font-medium"
                  style={{ color: entry.rank === 1 ? "#d5b9cc" : "rgba(191,208,202,0.7)" }}
                >
                  {entry.totalPoints.toFixed(1)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Danger zone — owner only */}
      {isOwner && (
        <div
          className="rounded-2xl p-6 border"
          style={{ background: "rgba(213,120,120,0.03)", borderColor: "rgba(213,120,120,0.16)" }}
        >
          <p
            className="text-[10px] uppercase tracking-[0.18em] mb-1"
            style={{ color: "rgba(213,120,120,0.55)" }}
          >
            Danger Zone
          </p>
          <div className="flex items-center justify-between gap-4 mt-3">
            <p className="text-[12px]" style={{ color: "rgba(190,197,204,0.4)" }}>
              Permanently delete this league, its lineups, and all scores. This cannot be undone.
            </p>
            <button
              onClick={() => { setShowDelete(true); setDeleteConfirmText(""); setDeleteError(""); }}
              className="shrink-0 px-4 py-2 rounded-xl text-[12px] border transition-all"
              style={{ background: "rgba(213,120,120,0.08)", borderColor: "rgba(213,120,120,0.25)", color: "#e0a0a0" }}
            >
              Delete League
            </button>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {showDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(8px)" }}
          onClick={(e) => e.target === e.currentTarget && !deleting && setShowDelete(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl p-7 border"
            style={{ background: "rgba(12,13,14,0.95)", borderColor: "rgba(213,120,120,0.25)" }}
          >
            <p
              className="text-[10px] uppercase tracking-[0.18em] mb-1"
              style={{ color: "rgba(213,120,120,0.55)" }}
            >
              This cannot be undone
            </p>
            <h2 className="text-lg font-semibold tracking-tight mb-4" style={{ color: "#d2d5d8" }}>
              Delete "{leagueName}"?
            </h2>
            <p className="text-[12px] mb-4" style={{ color: "rgba(190,197,204,0.4)" }}>
              All members, lineups, and scores in this league will be permanently deleted. Type{" "}
              <span className="font-mono" style={{ color: "#d2d5d8" }}>{leagueName}</span> to confirm.
            </p>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleDelete()}
              autoFocus
              className="w-full rounded-xl px-4 py-2.5 text-[13px] focus:outline-none transition-all border mb-4"
              style={{ background: "rgba(255,255,255,0.03)", borderColor: "rgba(213,120,120,0.2)", color: "#d2d5d8" }}
            />

            {deleteError && (
              <p className="mb-4 text-[12px]" style={{ color: "rgba(255,120,120,0.8)" }}>
                {deleteError}
              </p>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => setShowDelete(false)}
                disabled={deleting}
                className="flex-1 py-2.5 rounded-xl text-[13px] border transition-all disabled:opacity-40"
                style={{ background: "transparent", borderColor: "rgba(255,255,255,0.07)", color: "rgba(210,213,216,0.4)" }}
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting || deleteConfirmText !== leagueName}
                className="flex-1 py-2.5 rounded-xl text-[13px] border transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                style={{ background: "rgba(213,120,120,0.12)", borderColor: "rgba(213,120,120,0.3)", color: "#e0a0a0" }}
              >
                {deleting ? "Deleting…" : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
