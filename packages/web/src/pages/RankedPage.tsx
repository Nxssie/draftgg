import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { TierBadge, TIER_COLORS } from "@/components/TierBadge";
import { ArrowUpRightIcon } from "@/components/icons";
import { useDdragonVersion } from "@/components/RiotIcons";
import { formatRelative } from "@/lib/format";
import { PageHeader } from "@/components/PageHeader";
import { DataTable, type Column } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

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

// Podium treatment for the top 3 — medal color and a faint row tint so the
// trio reads as a podium without breaking the table's quiet rhythm.
// Colors reuse the tier palette above (GOLD / SILVER / BRONZE).
const PODIUM: Record<number, { color: string; tint: string }> = {
  1: { color: TIER_COLORS.GOLD, tint: "rgba(227,197,101,0.05)" },
  2: { color: TIER_COLORS.SILVER, tint: "rgba(192,199,204,0.035)" },
  3: { color: TIER_COLORS.BRONZE, tint: "rgba(176,141,87,0.04)" },
};

// This table's spacing comes from a grid gap + uniform row padding (see the
// gap prop below), not per-cell padding — so every column opts out of it.
const RANKED_COLUMNS: Column[] = [
  { key: "rank", label: "#", width: "44px", padX: "", padY: "" },
  { key: "player", label: "Player", width: "1fr", padX: "", padY: "" },
  { key: "tier", label: "Rank", width: "108px", align: "center", padX: "", padY: "" },
  { key: "record", label: "W–L", width: "140px", align: "right", padX: "", padY: "" },
  { key: "link", width: "40px", padX: "", padY: "" },
];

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
      <PageHeader eyebrow="Ranked" title="Ranked Leaderboard" />

      {/* Queue filter + search-any-player link */}
      <div className="flex items-center justify-between gap-4">
        {queues.length > 0 && (
          <ToggleGroup value={[queue ?? queues[0].id]} onValueChange={(v) => v[0] && setQueue(v[0])}>
            {queues.map((q) => (
              <ToggleGroupItem key={q.id} value={q.id}>
                {q.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <Button
          render={<Link to="/ranked/search" />}
          nativeButton={false}
          variant="ghost"
          size="sm"
          className="ml-auto text-[rgba(190,197,204,0.45)]"
        >
          Search a player →
        </Button>
      </div>

      {/* Loading */}
      {loading && (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16 rounded-2xl bg-surface" />
          ))}
        </div>
      )}

      {/* Empty */}
      {!loading && data && data.entries.length === 0 && (
        <EmptyState>No ranked players yet — link your Riot account from the Me page.</EmptyState>
      )}

      {/* Table */}
      {!loading && data && data.entries.length > 0 && (
        <DataTable columns={RANKED_COLUMNS} className="bg-surface" gap="1rem">
          <DataTable.Header
            columns={RANKED_COLUMNS}
            className="border-line rounded-t-2xl px-5"
            labelClassName="tracking-eyebrow-xs text-fg-faint"
          />

          {data.entries.map((e, i) => {
            const total = e.wins + e.losses;
            const winrate = total > 0 ? Math.round((e.wins / total) * 100) : 0;
            const podium = PODIUM[e.rank];
            return (
              <DataTable.Row
                key={`${e.account.gameName}#${e.account.tagLine}`}
                isLast={i === data.entries.length - 1}
                className="px-5 py-3"
                style={podium ? { background: podium.tint } : undefined}
              >
                <DataTable.Cell col="rank">
                  {podium ? (
                    <RankMedal rank={e.rank} color={podium.color} />
                  ) : (
                    <span className="text-[14px] font-mono text-[rgba(190,197,204,0.5)]">{e.rank}</span>
                  )}
                </DataTable.Cell>
                <DataTable.Cell col="player">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar className="size-8 after:hidden">
                      {e.account.profileIconId && ddragonVersion && (
                        <AvatarImage
                          src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${e.account.profileIconId}.png`}
                          alt={e.account.gameName}
                          style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
                        />
                      )}
                      <AvatarFallback className="border border-primary-line bg-primary-tint text-[11px] font-medium text-primary">
                        {e.account.gameName[0]?.toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="text-[14px] truncate text-foreground">
                        {e.account.gameName}
                        <span className="text-[rgba(210,213,216,0.3)]">#{e.account.tagLine}</span>
                      </p>
                      <p className="text-label truncate text-fg-subtle">{e.account.platform.toUpperCase()}</p>
                    </div>
                  </div>
                </DataTable.Cell>
                <DataTable.Cell col="tier">
                  <TierBadge tier={e.tier} division={e.division} leaguePoints={e.leaguePoints} />
                </DataTable.Cell>
                <DataTable.Cell col="record">
                  <p className="text-ui font-mono text-foreground">
                    {e.wins}
                    <span className="text-fg-glyph">–</span>
                    {e.losses}
                  </p>
                  <p className="text-label text-fg-subtle">
                    {winrate}% · {formatRelative(e.updatedAt)}
                  </p>
                </DataTable.Cell>
                <DataTable.Cell col="link">
                  <Button
                    render={
                      <Link
                        to={`/ranked/players/${e.puuid}?queue=${queue ?? queues[0].id}`}
                        aria-label={`View ${e.account.gameName}'s profile`}
                        title={`View ${e.account.gameName}'s profile`}
                      />
                    }
                    nativeButton={false}
                    variant="bare"
                    size="icon"
                    className="-mr-2"
                  >
                    <ArrowUpRightIcon className="w-4 h-4" />
                  </Button>
                </DataTable.Cell>
              </DataTable.Row>
            );
          })}
        </DataTable>
      )}
    </div>
  );
}
