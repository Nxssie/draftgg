import { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { TierBadge, TIER_COLORS } from "../components/TierBadge";
import { ArrowUpRightIcon } from "../components/icons";
import { useDdragonVersion } from "../components/RiotIcons";

type RankedEntry = {
  rank: number;
  puuid: string;
  // Summoner identity only — the ranked ladder is public, so the linked
  // Discord account (avatar/display name) is deliberately never exposed here.
  account: { gameName: string; tagLine: string; platform: string; profileIconId: number | null };
  tier: string;
  division: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  updatedAt: number;
};

type RankedData = {
  gameId: string;
  queue: string;
  queues: { id: string; label: string }[];
  entries: RankedEntry[];
};

export function formatRelative(ts: number): string {
  const diff = Date.now() / 1000 - ts;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// Podium treatment for the top 3 — medal color and a faint row tint so the
// trio reads as a podium without breaking the table's quiet rhythm.
// Colors reuse the tier palette above (GOLD / SILVER / BRONZE).
const PODIUM: Record<number, { color: string; tint: string }> = {
  1: { color: TIER_COLORS.GOLD, tint: "rgba(227,197,101,0.05)" },
  2: { color: TIER_COLORS.SILVER, tint: "rgba(192,199,204,0.035)" },
  3: { color: TIER_COLORS.BRONZE, tint: "rgba(176,141,87,0.04)" },
};

function RankMedal({ rank, color }: { rank: number; color: string }) {
  return (
    <span
      className="w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-mono font-semibold"
      style={{
        background: color,
        color: "#0a0a10",
        // Inset top highlight for a metallic sheen; 1st place gets a larger glow.
        boxShadow:
          rank === 1
            ? `inset 0 1px 0 rgba(255,255,255,0.4), 0 0 0 1px ${color}55, 0 6px 20px ${color}38`
            : `inset 0 1px 0 rgba(255,255,255,0.35), 0 0 0 1px ${color}44, 0 4px 14px ${color}2e`,
      }}
    >
      {rank}
    </span>
  );
}

export function RankedPage() {
  const [queue, setQueue] = useState<string | null>(null);
  const [data, setData] = useState<RankedData | null>(null);
  const [loading, setLoading] = useState(true);
  const ddragonVersion = useDdragonVersion();

  useEffect(() => {
    setLoading(true);
    fetch(`/api/leaderboards/ranked${queue ? `?queue=${encodeURIComponent(queue)}` : ""}`)
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [queue]);

  const queues = data?.queues ?? [];

  return (
    <div className="space-y-8">
      <div className="border-b pb-6" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
          Ranked
        </p>
        <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight" style={{ color: "#d2d5d8" }}>
          Ranked Leaderboard
        </h1>
      </div>

      {/* Queue filter */}
      {queues.length > 0 && (
        <div className="flex items-center gap-2">
          {queues.map((q) => {
            const active = (queue ?? queues[0].id) === q.id;
            return (
              <button
                key={q.id}
                onClick={() => setQueue(q.id)}
                className="text-[13px] px-4 py-2 rounded-lg border transition-all"
                style={
                  active
                    ? {
                        background: "rgba(213,185,204,0.08)",
                        borderColor: "rgba(213,185,204,0.2)",
                        color: "#d5b9cc",
                      }
                    : {
                        background: "rgba(255,255,255,0.02)",
                        borderColor: "rgba(255,255,255,0.08)",
                        color: "rgba(190,197,204,0.35)",
                      }
                }
              >
                {q.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
          ))}
        </div>
      )}

      {/* Empty */}
      {!loading && data && data.entries.length === 0 && (
        <div className="rounded-2xl p-10 text-center border"
          style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
          <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            No ranked players yet — link your Riot account from the Me page.
          </p>
        </div>
      )}

      {/* Table */}
      {!loading && data && data.entries.length > 0 && (
        <div className="rounded-2xl border"
          style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
          {/* Column headers */}
          <div className="grid grid-cols-[44px_1fr_108px_140px_40px] items-center gap-4 px-5 py-3 border-b rounded-t-2xl"
            style={{ borderColor: "rgba(255,255,255,0.055)" }}>
            <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "rgba(190,197,204,0.28)" }}>#</span>
            <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "rgba(190,197,204,0.28)" }}>Player</span>
            <span className="text-[10px] uppercase tracking-[0.14em] text-center" style={{ color: "rgba(190,197,204,0.28)" }}>Rank</span>
            <span className="text-[10px] uppercase tracking-[0.14em] text-right" style={{ color: "rgba(190,197,204,0.28)" }}>W–L</span>
            <span />
          </div>

          {data.entries.map((e) => {
            const total = e.wins + e.losses;
            const winrate = total > 0 ? Math.round((e.wins / total) * 100) : 0;
            const podium = PODIUM[e.rank];
            return (
              <div key={`${e.account.gameName}#${e.account.tagLine}`}
                className="grid grid-cols-[44px_1fr_108px_140px_40px] items-center gap-4 px-5 py-3 border-b last:border-b-0 last:rounded-b-2xl"
                style={podium
                  ? { borderColor: "rgba(255,255,255,0.035)", background: podium.tint }
                  : { borderColor: "rgba(255,255,255,0.035)" }}>
                {podium ? (
                  <RankMedal rank={e.rank} color={podium.color} />
                ) : (
                  <span className="text-[14px] font-mono" style={{ color: "rgba(190,197,204,0.5)" }}>
                    {e.rank}
                  </span>
                )}
                <div className="flex items-center gap-3 min-w-0">
                  {e.account.profileIconId && ddragonVersion ? (
                    <img
                      src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${e.account.profileIconId}.png`}
                      alt={e.account.gameName} className="w-8 h-8 rounded-full shrink-0"
                      style={{ outline: "1px solid rgba(213,185,204,0.2)" }} />
                  ) : (
                    <div className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-medium border shrink-0"
                      style={{ background: "rgba(213,185,204,0.1)", borderColor: "rgba(213,185,204,0.2)", color: "#d5b9cc" }}>
                      {e.account.gameName[0]?.toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[14px] truncate" style={{ color: "#d2d5d8" }}>
                      {e.account.gameName}
                      <span style={{ color: "rgba(210,213,216,0.3)" }}>#{e.account.tagLine}</span>
                    </p>
                    <p className="text-[11px] truncate" style={{ color: "rgba(190,197,204,0.3)" }}>
                      {e.account.platform.toUpperCase()}
                    </p>
                  </div>
                </div>
                <TierBadge tier={e.tier} division={e.division} leaguePoints={e.leaguePoints} />
                <div className="text-right shrink-0">
                  <p className="text-[13px] font-mono" style={{ color: "#d2d5d8" }}>
                    {e.wins}<span style={{ color: "rgba(210,213,216,0.25)" }}>–</span>{e.losses}
                  </p>
                  <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
                    {winrate}% · {formatRelative(e.updatedAt)}
                  </p>
                </div>
                <Link
                  to={`/ranked/players/${e.puuid}?queue=${queue ?? queues[0].id}`}
                  aria-label={`View ${e.account.gameName}'s profile`}
                  title={`View ${e.account.gameName}'s profile`}
                  className="w-9 h-9 -mr-2 rounded-lg flex items-center justify-center transition-colors hover:bg-white/[0.05]"
                  style={{ color: "rgba(190,197,204,0.25)" }}
                >
                  <ArrowUpRightIcon className="w-4 h-4" />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
