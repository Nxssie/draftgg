import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";

type TeamInfo = {
  name: string;
  acronym: string;
};

type Match = {
  id: string;
  bestOf: number;
  status: string;
  team1Id: string;
  team2Id: string;
  winnerId: string | null;
  startedAt: number | null;
  endedAt: number | null;
  team1: TeamInfo | null;
  team2: TeamInfo | null;
};

type Matchday = {
  id: string;
  gameweekNumber: number;
  status: string;
  lockAt: number;
  startsAt: number | null;
  endsAt: number | null;
  splitId: string;
};

type Split = {
  id: string;
  slug: string;
  name: string;
  leagueId: string;
};

type League = {
  id: string;
  slug: string;
  name: string;
};

function formatTimestamp(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000);
  if (diffDays === 0) return `Today ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;
  if (diffDays === 1) return `Yesterday ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function StatusBadge({ status }: { status: string }) {
  if (status === "final") {
    return (
      <span className="text-[10px] font-medium tracking-wide px-2 py-0.5 rounded-md border"
        style={{ borderColor: "rgba(191,208,202,0.2)", color: "#bfd0ca", background: "rgba(191,208,202,0.06)" }}>
        Final
      </span>
    );
  }
  if (status === "live") {
    return (
      <span className="text-[10px] font-medium tracking-wide px-2 py-0.5 rounded-md border flex items-center gap-1.5"
        style={{ borderColor: "rgba(191,208,202,0.3)", color: "#bfd0ca", background: "rgba(191,208,202,0.08)" }}>
        <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "#bfd0ca" }} />
        Live
      </span>
    );
  }
  return (
    <span className="text-[10px] font-medium tracking-wide px-2 py-0.5 rounded-md border"
      style={{ borderColor: "rgba(210,213,216,0.1)", color: "rgba(210,213,216,0.3)", background: "transparent" }}>
      {status}
    </span>
  );
}

export function MatchesPage() {
  const { matchdayId } = useParams<{ matchdayId: string }>();
  const [matchday, setMatchday] = useState<Matchday | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [split, setSplit] = useState<Split | null>(null);
  const [league, setLeague] = useState<League | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!matchdayId) return;
    setLoading(true);
    fetch(`/api/matchdays/${matchdayId}`)
      .then((r) => r.json())
      .then((data) => {
        setMatchday(data.matchday);
        setMatches(data.matches as Match[]);
        setSplit(data.split);
        setLeague(data.league);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [matchdayId]);

  const gameweek = matchday?.gameweekNumber;
  const leagueName = league?.name ?? split?.name ?? "";
  const matchCount = matches.length;
  const finalCount = matches.filter((m) => m.status === "final").length;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-end justify-between border-b pb-6" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
            {leagueName || "Gameweek"} {gameweek ? `· GW ${gameweek}` : ""}
          </p>
          <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight" style={{ color: "#d2d5d8" }}>
            Match Results
          </h1>
          {matchday && (
            <p className="text-[13px] mt-2" style={{ color: "rgba(190,197,204,0.38)" }}>
              {matchCount} match{matchCount !== 1 ? "es" : ""}
              {finalCount > 0 ? ` · ${finalCount} final` : ""}
              {matchday.lockAt && (
                <span className="ml-2">· Locked {formatTimestamp(matchday.lockAt)}</span>
              )}
            </p>
          )}
        </div>
        <StatusBadge status={matchday?.status ?? ""} />
      </div>

      {/* Loading */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
          ))}
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-2xl p-10 text-center border" style={{
          background: "rgba(255,255,255,0.02)",
          borderColor: "rgba(255,255,255,0.055)",
        }}>
          <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            No matches in this gameweek.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {matches.map((match) => {
            const winner = match.winnerId === match.team1Id ? "t1" : match.winnerId === match.team2Id ? "t2" : null;
            const isFinished = match.status === "final";
            const scoreLine = match.bestOf === 1 ? "BO1" : `BO${match.bestOf}`;

            return (
              <div
                key={match.id}
                className="rounded-2xl border transition-all duration-200 hover:opacity-90"
                style={{
                  background: "rgba(255,255,255,0.02)",
                  borderColor: "rgba(255,255,255,0.055)",
                }}
              >
                <div className="flex items-center px-6 xl:px-8 py-4">
                  {/* Team 1 */}
                  <div className="flex-1 flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center border shrink-0"
                      style={{
                        background: winner === "t1" ? "rgba(191,208,202,0.1)" : "rgba(255,255,255,0.03)",
                        borderColor: winner === "t1" ? "rgba(191,208,202,0.25)" : "rgba(255,255,255,0.06)",
                      }}>
                      <span className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: winner === "t1" ? "#bfd0ca" : "rgba(210,213,216,0.35)" }}>
                        {match.team1?.acronym?.slice(0, 4) ?? "—"}
                      </span>
                    </div>
                    <span className="text-[14px] truncate"
                      style={{ color: winner === "t1" ? "#d2d5d8" : "rgba(210,213,216,0.35)" }}>
                      {match.team1?.name ?? "—"}
                    </span>
                  </div>

                  {/* Center: score / status */}
                  <div className="flex flex-col items-center px-4 shrink-0">
                    {isFinished ? (
                      <span className="text-[11px] font-semibold" style={{ color: "rgba(255,255,255,0.55)" }}>
                        {(match.bestOf > 1 ? "2" : "1")}
                        {match.bestOf > 1 ? (
                          <span className="text-[11px] font-mono" style={{ color: "rgba(210,213,216,0.2)" }}>
                            —{(match.bestOf === 3 ? "1" : "3")}
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono" style={{ color: "rgba(210,213,216,0.2)" }}>
                        {scoreLine}
                      </span>
                    )}
                    <span className="text-[10px] mt-0.5 tracking-wide"
                      style={{ color: "rgba(190,197,204,0.25)" }}>
                      {match.startedAt ? formatTimestamp(match.startedAt) : "—"}
                    </span>
                  </div>

                  {/* Team 2 */}
                  <div className="flex-1 flex items-center justify-end gap-3 min-w-0">
                    <span className="text-[14px] truncate text-right"
                      style={{ color: winner === "t2" ? "#d2d5d8" : "rgba(210,213,216,0.35)" }}>
                      {match.team2?.name ?? "—"}
                    </span>
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center border shrink-0"
                      style={{
                        background: winner === "t2" ? "rgba(191,208,202,0.1)" : "rgba(255,255,255,0.03)",
                        borderColor: winner === "t2" ? "rgba(191,208,202,0.25)" : "rgba(255,255,255,0.06)",
                      }}>
                      <span className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: winner === "t2" ? "#bfd0ca" : "rgba(210,213,216,0.35)" }}>
                        {match.team2?.acronym?.slice(0, 4) ?? "—"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer back link */}
      <div className="pt-4">
        <Link to="/leagues" className="text-[13px] transition-colors inline-flex items-center gap-1"
          style={{ color: "rgba(190,197,204,0.3)" }}>
          ← Back to Leagues
        </Link>
      </div>
    </div>
  );
}