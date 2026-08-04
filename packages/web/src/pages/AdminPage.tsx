import { useState, useEffect } from "react";
import { useDdragonVersion } from "../components/RiotIcons";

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

type ImportResult = {
  ok: boolean;
  created?: boolean;
  user?: { id: string; displayName: string };
  account?: { gameName: string; tagLine: string; platform: string; region: string };
  standings?: {
    queueType: string;
    tier: string;
    rank: string;
    leaguePoints: number;
    wins: number;
    losses: number;
  }[];
};

type TrackedPlayer = {
  userId: string;
  displayName: string;
  profileIconId: number | null;
  gameId: string;
  platform: string;
  region: string;
  gameName: string;
  tagLine: string;
  puuid: string;
  lastSyncAt: number | null;
  standings: {
    queueType: string;
    tier: string;
    rank: string;
    leaguePoints: number;
    wins: number;
    losses: number;
  }[];
};

const inputStyle = {
  background: "rgba(255,255,255,0.03)",
  borderColor: "rgba(255,255,255,0.08)",
  color: "#d2d5d8",
} as const;

export function AdminPage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [riotId, setRiotId] = useState("");
  const [platform, setPlatform] = useState("euw1");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [players, setPlayers] = useState<TrackedPlayer[]>([]);
  const [playersLoading, setPlayersLoading] = useState(true);
  const ddragonVersion = useDdragonVersion();
  const [confirmPuuid, setConfirmPuuid] = useState<string | null>(null);

  const loadPlayers = () => {
    setPlayersLoading(true);
    fetch("/api/admin/tracked-players", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setPlayers(data.players ?? []))
      .catch(() => setPlayers([]))
      .finally(() => setPlayersLoading(false));
  };

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setIsAdmin(Boolean(data.user?.isAdmin)))
      .catch(() => setIsAdmin(false))
      .finally(() => setAuthChecked(true));
    loadPlayers();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/admin/import-ranked-player", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ riotId, platform }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `Import failed (${res.status})`);
        return;
      }
      setResult(data);
      loadPlayers();
    } catch {
      setError("Import failed — is the worker running?");
    } finally {
      setSubmitting(false);
    }
  };

  const removePlayer = async (p: TrackedPlayer) => {
    if (confirmPuuid !== p.puuid) {
      setConfirmPuuid(p.puuid);
      return;
    }
    setConfirmPuuid(null);
    try {
      await fetch("/api/admin/delete-ranked-player", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ puuid: p.puuid }),
      });
      loadPlayers();
    } catch {
      // Keep the row; the user can retry.
    }
  };

  const platformLabel = (id: string) => PLATFORMS.find((p) => p.id === id)?.label ?? id.toUpperCase();

  if (!authChecked) {
    return <div className="h-40 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />;
  }

  if (!isAdmin) {
    return (
      <div className="rounded-2xl p-10 text-center border"
        style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
          This page is restricted to admins.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="border-b pb-6" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
          Admin
        </p>
        <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight" style={{ color: "#d2d5d8" }}>
          Ranked Leaderboard
        </h1>
      </div>

      <form onSubmit={submit} className="rounded-2xl border p-6 space-y-4"
        style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.45)" }}>
          Add a summoner to the ranked leaderboard without them linking an account. The import resolves the
          Riot ID and snapshots their league-v4 standings.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={riotId}
            onChange={(e) => setRiotId(e.target.value)}
            placeholder="GameName#Tag"
            required
            className="px-3.5 py-2 rounded-lg border text-[13px] outline-none w-52 font-mono"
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
            {submitting ? "Importing…" : "Import player"}
          </button>
        </div>
        {error && <p className="text-[12px]" style={{ color: "#d5b9cc" }}>{error}</p>}
      </form>

      {result && (
        <div className="rounded-2xl border p-6 space-y-4"
          style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
          <p className="text-[13px]" style={{ color: "#d2d5d8" }}>
            <span className="uppercase tracking-wide text-[10px] mr-2" style={{ color: "rgba(190,197,204,0.28)" }}>
              {result.created ? "New" : "Already tracked"}
            </span>
            {result.user?.displayName}
            {result.account && (
              <span style={{ color: "rgba(210,213,216,0.3)" }}>
                {" "}#{result.account.tagLine} · {result.account.platform.toUpperCase()} · {result.account.region}
              </span>
            )}
          </p>
          {result.standings && result.standings.length === 0 ? (
            <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
              No ranked entries this split — the player won't appear on the leaderboard.
            </p>
          ) : (
            <div className="space-y-1.5">
              {result.standings?.map((s) => (
                <div key={s.queueType}
                  className="flex items-center justify-between rounded-xl px-4 py-2.5 border"
                  style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
                  <p className="text-[12px] uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.4)" }}>
                    {s.queueType === "RANKED_SOLO_5x5" ? "Solo/Duo" : "Flex"}
                  </p>
                  <p className="text-[13px] font-mono" style={{ color: "#d2d5d8" }}>
                    {s.tier} {s.rank} · {s.leaguePoints} LP
                  </p>
                  <p className="text-[12px] font-mono" style={{ color: "rgba(190,197,204,0.4)" }}>
                    {s.wins}–{s.losses}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tracked players */}
      <div>
        <div className="flex items-baseline justify-between mb-3">
          <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "rgba(190,197,204,0.28)" }}>
            Tracked players
          </p>
          <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {players.length} tracked
          </p>
        </div>
        {playersLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
            ))}
          </div>
        ) : players.length === 0 ? (
          <div className="rounded-2xl p-8 text-center border"
            style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
            <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
              No tracked players yet — import one above.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {players.map((p) => (
              <div key={p.puuid}
                className="flex items-center justify-between rounded-2xl px-5 py-3 border"
                style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
                <div className="flex items-center gap-3 min-w-0">
                  {p.profileIconId && ddragonVersion ? (
                    <img
                      src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${p.profileIconId}.png`}
                      alt={p.gameName} className="w-8 h-8 rounded-full shrink-0"
                      style={{ outline: "1px solid rgba(213,185,204,0.2)" }} />
                  ) : (
                    <div className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-medium border shrink-0"
                      style={{ background: "rgba(213,185,204,0.1)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }}>
                      {p.gameName[0]?.toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[14px] truncate" style={{ color: "#d2d5d8" }}>
                      {p.displayName}
                      <span style={{ color: "rgba(210,213,216,0.3)" }}>#{p.tagLine}</span>
                    </p>
                    <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
                      {platformLabel(p.platform)}
                      {p.standings.length > 0
                        ? ` · ${p.standings[0].tier} ${p.standings[0].rank} ${p.standings[0].leaguePoints} LP`
                        : " · unranked this split"}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => removePlayer(p)}
                  className="text-[12px] px-3 py-1.5 rounded-lg border transition-all shrink-0"
                  style={{
                    background: confirmPuuid === p.puuid ? "rgba(248,113,113,0.1)" : "rgba(255,255,255,0.02)",
                    borderColor: confirmPuuid === p.puuid ? "rgba(248,113,113,0.35)" : "rgba(255,255,255,0.08)",
                    color: confirmPuuid === p.puuid ? "#fca5a5" : "rgba(190,197,204,0.4)",
                  }}
                >
                  {confirmPuuid === p.puuid ? "Confirm?" : "Remove"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
