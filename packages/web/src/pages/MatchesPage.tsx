import { useState, useEffect, type CSSProperties } from "react";
import { useParams, Link } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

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
      <Badge
        variant="tone"
        style={{ "--tone": "#bfd0ca" } as CSSProperties}
        className="h-auto rounded-md px-2 py-0.5 text-[10px] font-medium tracking-wide"
      >
        Final
      </Badge>
    );
  }
  if (status === "live") {
    return (
      <Badge
        variant="tone"
        style={{ "--tone": "#bfd0ca" } as CSSProperties}
        className="h-auto gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-medium tracking-wide"
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-secondary" />
        Live
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="h-auto rounded-md border-[rgba(210,213,216,0.1)] bg-transparent px-2 py-0.5 text-[10px] font-medium tracking-wide text-[rgba(210,213,216,0.3)]"
    >
      {status}
    </Badge>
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
      <PageHeader
        eyebrow={`${leagueName || "Gameweek"} ${gameweek ? `· GW ${gameweek}` : ""}`}
        title="Match Results"
        description={
          matchday && (
            <>
              {matchCount} match{matchCount !== 1 ? "es" : ""}
              {finalCount > 0 ? ` · ${finalCount} final` : ""}
              {matchday.lockAt && <span className="ml-2">· Locked {formatTimestamp(matchday.lockAt)}</span>}
            </>
          )
        }
        action={<StatusBadge status={matchday?.status ?? ""} />}
      />

      {/* Loading */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 rounded-2xl bg-surface" />
          ))}
        </div>
      ) : matches.length === 0 ? (
        <EmptyState>No matches in this gameweek.</EmptyState>
      ) : (
        <div className="space-y-2">
          {matches.map((match) => {
            const winner = match.winnerId === match.team1Id ? "t1" : match.winnerId === match.team2Id ? "t2" : null;
            const isFinished = match.status === "final";
            const scoreLine = match.bestOf === 1 ? "BO1" : `BO${match.bestOf}`;

            return (
              <div
                key={match.id}
                className="rounded-2xl border border-line bg-surface transition-all duration-200 hover:opacity-90"
              >
                <div className="flex items-center px-6 xl:px-8 py-4">
                  {/* Team 1 */}
                  <div className="flex-1 flex items-center gap-3 min-w-0">
                    <div
                      className={
                        winner === "t1"
                          ? "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-secondary-line-strong bg-secondary-tint-strong"
                          : "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-muted"
                      }
                    >
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: winner === "t1" ? "#bfd0ca" : "rgba(210,213,216,0.35)" }}
                      >
                        {match.team1?.acronym?.slice(0, 4) ?? "—"}
                      </span>
                    </div>
                    <span
                      className="text-[14px] truncate"
                      style={{ color: winner === "t1" ? "#d2d5d8" : "rgba(210,213,216,0.35)" }}
                    >
                      {match.team1?.name ?? "—"}
                    </span>
                  </div>

                  {/* Center: score / status */}
                  <div className="flex flex-col items-center px-4 shrink-0">
                    {isFinished ? (
                      <span className="text-[11px] font-semibold text-[rgba(255,255,255,0.55)]">
                        {match.bestOf > 1 ? "2" : "1"}
                        {match.bestOf > 1 ? (
                          <span className="text-[11px] font-mono text-[rgba(210,213,216,0.2)]">
                            —{match.bestOf === 3 ? "1" : "3"}
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono text-[rgba(210,213,216,0.2)]">{scoreLine}</span>
                    )}
                    <span className="mt-0.5 text-[10px] tracking-wide text-fg-ghost">
                      {match.startedAt ? formatTimestamp(match.startedAt) : "—"}
                    </span>
                  </div>

                  {/* Team 2 */}
                  <div className="flex-1 flex items-center justify-end gap-3 min-w-0">
                    <span
                      className="text-[14px] truncate text-right"
                      style={{ color: winner === "t2" ? "#d2d5d8" : "rgba(210,213,216,0.35)" }}
                    >
                      {match.team2?.name ?? "—"}
                    </span>
                    <div
                      className={
                        winner === "t2"
                          ? "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-secondary-line-strong bg-secondary-tint-strong"
                          : "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-muted"
                      }
                    >
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: winner === "t2" ? "#bfd0ca" : "rgba(210,213,216,0.35)" }}
                      >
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
        <Link to="/leagues" className="inline-flex items-center gap-1 text-ui text-fg-subtle transition-colors">
          ← Back to Leagues
        </Link>
      </div>
    </div>
  );
}
