import { TierBadge } from "@/components/TierBadge";
import { Stat } from "@/components/Stat";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ladderPosition } from "@/lib/ranked";
import {
  estimateMmr,
  estimatePercentile,
  mmrVerdict,
  MMR_VERDICT_LABEL,
  computeMmrTrend,
  type HistoryPointLike,
  type RankedResultLike,
  type StandingLike,
} from "@/lib/mmr";

export type RankedSummary = {
  gameId: string;
  queue: string;
  queues: { id: string; label: string }[];
  standing: (StandingLike & { wins: number; losses: number; updatedAt: number }) | null;
  history: HistoryPointLike[];
  rankedMatches: RankedResultLike[];
};

const TREND_COLOR: Record<"up" | "down" | "flat", string> = {
  up: "#8fd3a8",
  down: "#e08a8a",
  flat: "#bec5cc",
};

const TREND_LABEL: Record<"up" | "down" | "flat", string> = {
  up: "Trending up",
  down: "Trending down",
  flat: "Stable",
};

const VERDICT_TONE: Record<string, string> = {
  excellent: "#f2e6c9",
  good: "#8fd3a8",
  average: "#e3c565",
  "below-average": "#e0a875",
  "needs-work": "#e08a8a",
};

// Small, non-interactive line — the full Ladder Evolution chart already
// lives on the public player page; this card only needs to show direction.
function MmrSparkline({ points, color }: { points: HistoryPointLike[]; color: string }) {
  const W = 200;
  const H = 40;
  const positions = points.map((p) => ladderPosition(p.tier, p.rank, p.leaguePoints));
  const min = Math.min(...positions);
  const max = Math.max(...positions);
  const span = Math.max(max - min, 1);
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (pos: number) => H - ((pos - min) / span) * (H - 4) - 2;

  const linePath = positions.map((pos, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(pos).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${W},${H} L0,${H} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-10" preserveAspectRatio="none">
      <path d={areaPath} fill={color} opacity="0.12" />
      <path d={linePath} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function MmrCard({
  data,
  loading,
  onQueueChange,
}: {
  data: RankedSummary | null;
  loading: boolean;
  onQueueChange: (queue: string) => void;
}) {
  if (loading) {
    return <Skeleton className="h-40 rounded-2xl bg-surface" />;
  }

  if (!data || data.queues.length === 0) return null;

  const queueLabel = data.queues.find((q) => q.id === data.queue)?.label ?? data.queue;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <p className="eyebrow">MMR Estimate</p>
        {data.queues.length > 1 && (
          <ToggleGroup value={[data.queue]} onValueChange={(v) => v[0] && onQueueChange(v[0])} size="sm">
            {data.queues.map((q) => (
              <ToggleGroupItem key={q.id} value={q.id} className="rounded-lg bg-transparent border-white/[0.06]">
                {q.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>

      <div className="rounded-2xl border border-line bg-surface p-5">
        {!data.standing ? (
          <EmptyState>Not placed in {queueLabel} yet — play a few ranked games to get an estimate.</EmptyState>
        ) : (
          <MmrCardBody standing={data.standing} history={data.history} rankedMatches={data.rankedMatches} queueLabel={queueLabel} />
        )}
      </div>
    </div>
  );
}

function MmrCardBody({
  standing,
  history,
  rankedMatches,
  queueLabel,
}: {
  standing: NonNullable<RankedSummary["standing"]>;
  history: HistoryPointLike[];
  rankedMatches: RankedResultLike[];
  queueLabel: string;
}) {
  const mmr = estimateMmr(standing);
  const percentile = estimatePercentile(standing);
  const verdict = mmrVerdict(percentile);
  const trend = computeMmrTrend(history, rankedMatches);
  const trendColor = TREND_COLOR[trend.direction];

  return (
    <div className="flex flex-wrap items-center gap-6">
      <TierBadge tier={standing.tier} division={standing.rank} leaguePoints={standing.leaguePoints} />

      <div className="flex flex-wrap items-center gap-6 flex-1 min-w-0">
        <Stat value={mmr.toLocaleString()} caption={`Estimated MMR · ${queueLabel}`} />
        <Stat
          value={
            <span className="inline-flex items-center gap-1" style={{ color: trendColor }}>
              {trend.direction === "up" ? "▲" : trend.direction === "down" ? "▼" : "—"}
              {trend.direction === "flat" ? "Flat" : `${Math.abs(trend.deltaMmr)}`}
            </span>
          }
          caption={TREND_LABEL[trend.direction]}
        />
        <Stat
          value={<span style={{ color: VERDICT_TONE[verdict] }}>{MMR_VERDICT_LABEL[verdict]}</span>}
          caption={`Better than ~${percentile}% of ranked players`}
        />
        {trend.recentWinrate !== null && (
          <Stat
            value={`${Math.round(trend.recentWinrate)}%`}
            caption={`Win rate, last ${trend.recentGames} games`}
          />
        )}
      </div>

      {history.length >= 2 && (
        <div className="w-full sm:w-48 shrink-0">
          <MmrSparkline points={history} color={trendColor} />
        </div>
      )}

      <p className="w-full text-[11px] text-fg-ghost">
        Simulated from your rank ladder position and recent results — not Riot's real internal
        matchmaking rating, which is never published.
      </p>
    </div>
  );
}
