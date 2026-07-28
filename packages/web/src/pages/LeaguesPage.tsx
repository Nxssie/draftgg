import { useState, useEffect } from "react";
import { Link } from "react-router-dom";

type League = {
  id: string;
  name: string;
  type: string;
  gameId: string;
  leagueId: string;
  leagueSlug: string;
  leagueName: string;
  joinCode: string | null;
  memberCount: number;
  role: string;
};

type CompetitiveLeague = {
  id: string;
  slug: string;
  name: string;
  region: string;
};

export function LeaguesPage() {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [loading, setLoading] = useState(true);

  const [joinCode, setJoinCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");

  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [competitiveLeagues, setCompetitiveLeagues] = useState<CompetitiveLeague[]>([]);
  const [selectedLeagueId, setSelectedLeagueId] = useState("");

  useEffect(() => {
    fetch("/api/games/lol/leagues", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        const options: CompetitiveLeague[] = data.leagues ?? [];
        setCompetitiveLeagues(options);
        setSelectedLeagueId((prev) => prev || options[0]?.id || "");
      })
      .catch(() => {});
  }, []);

  const fetchLeagues = () => {
    setLoading(true);
    fetch("/api/leagues/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setLeagues(data.leagues ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchLeagues(); }, []);

  const handleJoin = async () => {
    if (!joinCode || joining) return;
    setJoining(true);
    setJoinError("");
    try {
      const res = await fetch("/api/leagues/join", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ joinCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setJoinError(data.error ?? "Failed to join league");
      } else {
        setJoinCode("");
        fetchLeagues();
      }
    } catch {
      setJoinError("Network error");
    } finally {
      setJoining(false);
    }
  };

  const handleCreate = async () => {
    if (!createName.trim() || !selectedLeagueId || creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const res = await fetch("/api/leagues", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: createName.trim(),
          gameId: "lol",
          leagueId: selectedLeagueId,
          type: "private",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCreateError(data.error ?? "Failed to create league");
      } else {
        setShowCreate(false);
        setCreateName("");
        fetchLeagues();
      }
    } catch {
      setCreateError("Network error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-10">
      <div
        className="flex items-end justify-between border-b pb-6"
        style={{ borderColor: "rgba(255,255,255,0.055)" }}
      >
        <div>
          <p
            className="text-[10px] uppercase tracking-[0.18em] mb-2"
            style={{ color: "rgba(190,197,204,0.28)" }}
          >
            Compete
          </p>
          <h1
            className="text-2xl xl:text-3xl font-semibold tracking-tight"
            style={{ color: "#d2d5d8" }}
          >
            Leagues
          </h1>
        </div>
        <button
          onClick={() => { setShowCreate(true); setCreateError(""); }}
          className="px-4 py-2 rounded-xl text-[13px] border transition-all"
          style={{
            background: "rgba(213,185,204,0.08)",
            borderColor: "rgba(213,185,204,0.2)",
            color: "#d5b9cc",
          }}
        >
          Create League
        </button>
      </div>

      {/* Join via code */}
      <div
        className="rounded-2xl p-6 border"
        style={{
          background: "rgba(255,255,255,0.02)",
          borderColor: "rgba(255,255,255,0.055)",
        }}
      >
        <p
          className="text-[11px] uppercase tracking-[0.15em] mb-4"
          style={{ color: "rgba(190,197,204,0.28)" }}
        >
          Join via invite code
        </p>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Enter code..."
            value={joinCode}
            onChange={(e) => { setJoinCode(e.target.value); setJoinError(""); }}
            onKeyDown={(e) => e.key === "Enter" && handleJoin()}
            className="flex-1 rounded-xl px-4 py-2.5 text-[13px] focus:outline-none transition-all border"
            style={{
              background: "rgba(255,255,255,0.03)",
              borderColor: joinError ? "rgba(255,120,120,0.4)" : "rgba(255,255,255,0.07)",
              color: "#d2d5d8",
            }}
          />
          <button
            onClick={handleJoin}
            disabled={!joinCode || joining}
            className="px-5 py-2.5 rounded-xl text-[13px] border transition-all disabled:opacity-30 disabled:cursor-not-allowed"
            style={{
              background: "rgba(191,208,202,0.08)",
              borderColor: "rgba(191,208,202,0.2)",
              color: "#bfd0ca",
            }}
          >
            {joining ? "Joining…" : "Join"}
          </button>
        </div>
        {joinError && (
          <p className="mt-2 text-[12px]" style={{ color: "rgba(255,120,120,0.8)" }}>
            {joinError}
          </p>
        )}
      </div>

      {/* League list */}
      <div className="space-y-2">
        <p
          className="text-[10px] uppercase tracking-[0.18em] mb-4"
          style={{ color: "rgba(190,197,204,0.28)" }}
        >
          Your Leagues
        </p>

        {loading ? (
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="h-[72px] rounded-2xl animate-pulse"
                style={{ background: "rgba(255,255,255,0.03)" }}
              />
            ))}
          </div>
        ) : leagues.length === 0 ? (
          <p className="text-[13px] py-4" style={{ color: "rgba(190,197,204,0.3)" }}>
            You haven't joined any leagues yet.
          </p>
        ) : (
          leagues.map((league) => (
            <Link
              key={league.id}
              to={`/leagues/${league.id}/leaderboard`}
              className="flex items-center justify-between rounded-2xl p-5 border transition-all duration-200"
              style={{
                background: "rgba(255,255,255,0.02)",
                borderColor: "rgba(255,255,255,0.055)",
              }}
            >
              <div className="flex items-center gap-4">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center border"
                  style={{
                    background: "rgba(191,208,202,0.08)",
                    borderColor: "rgba(191,208,202,0.18)",
                  }}
                >
                  <span
                    className="text-[10px] font-medium uppercase tracking-wide"
                    style={{ color: "#bfd0ca" }}
                  >
                    {league.leagueSlug}
                  </span>
                </div>
                <div>
                  <p className="text-[14px] font-medium" style={{ color: "#d2d5d8" }}>
                    {league.name}
                  </p>
                  <p
                    className="text-[12px] mt-0.5"
                    style={{ color: "rgba(190,197,204,0.35)" }}
                  >
                    {league.leagueName} · {league.type === "global" ? "Global" : "Private"} ·{" "}
                    {league.memberCount.toLocaleString()} member
                    {league.memberCount !== 1 ? "s" : ""}
                    {league.role === "owner" && (
                      <span
                        className="ml-2 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wide border"
                        style={{
                          background: "rgba(213,185,204,0.08)",
                          borderColor: "rgba(213,185,204,0.2)",
                          color: "#d5b9cc",
                        }}
                      >
                        owner
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <span className="text-sm" style={{ color: "rgba(190,197,204,0.2)" }}>
                →
              </span>
            </Link>
          ))
        )}
      </div>

      {/* Create League modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(8px)" }}
          onClick={(e) => e.target === e.currentTarget && setShowCreate(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl p-7 border"
            style={{
              background: "rgba(12,13,14,0.95)",
              borderColor: "rgba(255,255,255,0.09)",
            }}
          >
            <p
              className="text-[10px] uppercase tracking-[0.18em] mb-1"
              style={{ color: "rgba(190,197,204,0.28)" }}
            >
              New League
            </p>
            <h2
              className="text-lg font-semibold tracking-tight mb-6"
              style={{ color: "#d2d5d8" }}
            >
              Create a private league
            </h2>

            <label
              className="block text-[11px] uppercase tracking-[0.15em] mb-2"
              style={{ color: "rgba(190,197,204,0.4)" }}
            >
              League name
            </label>
            <input
              type="text"
              placeholder="My Fantasy League"
              value={createName}
              onChange={(e) => { setCreateName(e.target.value); setCreateError(""); }}
              onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              autoFocus
              className="w-full rounded-xl px-4 py-2.5 text-[13px] focus:outline-none transition-all border mb-5"
              style={{
                background: "rgba(255,255,255,0.03)",
                borderColor: createError ? "rgba(255,120,120,0.4)" : "rgba(255,255,255,0.07)",
                color: "#d2d5d8",
              }}
            />

            <label
              className="block text-[11px] uppercase tracking-[0.15em] mb-2"
              style={{ color: "rgba(190,197,204,0.4)" }}
            >
              Competitive league
            </label>
            <select
              value={selectedLeagueId}
              onChange={(e) => setSelectedLeagueId(e.target.value)}
              className="w-full rounded-xl px-4 py-2.5 text-[13px] focus:outline-none transition-all border mb-5 appearance-none cursor-pointer"
              style={{
                background: "rgba(255,255,255,0.03)",
                borderColor: "rgba(255,255,255,0.07)",
                color: "#d2d5d8",
              }}
            >
              {competitiveLeagues.map((l) => (
                <option key={l.id} value={l.id} style={{ background: "#0e0e16", color: "#d2d5d8" }}>
                  {l.name} ({l.region})
                </option>
              ))}
            </select>

            {createError && (
              <p className="mb-4 text-[12px]" style={{ color: "rgba(255,120,120,0.8)" }}>
                {createError}
              </p>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => setShowCreate(false)}
                className="flex-1 py-2.5 rounded-xl text-[13px] border transition-all"
                style={{
                  background: "transparent",
                  borderColor: "rgba(255,255,255,0.07)",
                  color: "rgba(210,213,216,0.4)",
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleCreate}
                disabled={!createName.trim() || !selectedLeagueId || creating}
                className="flex-1 py-2.5 rounded-xl text-[13px] border transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                style={{
                  background: "rgba(213,185,204,0.1)",
                  borderColor: "rgba(213,185,204,0.25)",
                  color: "#d5b9cc",
                }}
              >
                {creating ? "Creating…" : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
