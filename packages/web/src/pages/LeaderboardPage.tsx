import { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { DataTable, type Column } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";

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

const LEADERBOARD_COLUMNS: Column[] = [
  { key: "rank", label: "#", width: "48px", numeric: true },
  { key: "player", label: "Player", width: "1fr", padX: "px-4" },
  { key: "points", label: "Pts", width: "96px", align: "right", numeric: true },
];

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
      <PageHeader
        back={{ to: "/leagues", label: "Leagues" }}
        title={loading && !leagueName ? "Leaderboard" : leagueName}
        description={label}
        action={
          activeMatchdayId ? (
            <Button
              render={<Link to={`/leagues/${leagueId}/lineup/${activeMatchdayId}`} />}
              nativeButton={false}
              className="rounded-xl"
            >
              Build Lineup
            </Button>
          ) : !loading ? (
            <span className="text-meta text-fg-ghost">No active matchday</span>
          ) : null
        }
      />

      {/* Gameweek picker — grouped by split so GW numbers don't collide across splits */}
      {matchdays.length > 0 && (
        <ToggleGroup
          variant="secondary"
          size="sm"
          value={[selectedMatchdayId]}
          onValueChange={(v) => switchMatchday(v[0] ?? "")}
          className="flex-col items-start gap-3"
        >
          <ToggleGroupItem value="" className="border-white/[0.06]">
            Overall
          </ToggleGroupItem>
          {splitGroups.map((group) => (
            <div key={group.splitSlug}>
              <p className="mb-1.5 text-eyebrow uppercase tracking-eyebrow-sm text-fg-ghost">
                {group.splitSlug}
              </p>
              <div className="flex flex-wrap gap-2">
                {group.matchdays.map((md) => (
                  <ToggleGroupItem key={md.id} value={md.id} className="border-white/[0.06]">
                    GW{md.gameweekNumber}
                    {md.status !== "finalized" && <span className="ml-1.5 text-[10px] text-primary/45">●</span>}
                  </ToggleGroupItem>
                ))}
              </div>
            </div>
          ))}
        </ToggleGroup>
      )}

      {/* Table */}
      <DataTable columns={LEADERBOARD_COLUMNS}>
        <DataTable.Header columns={LEADERBOARD_COLUMNS} />

        {loading ? (
          [...Array(5)].map((_, i) => (
            <DataTable.Row key={i} isLast={i === 4}>
              <DataTable.Cell col="rank">
                <Skeleton className="h-3 w-5 rounded" />
              </DataTable.Cell>
              <DataTable.Cell col="player" className="flex items-center gap-3">
                <Skeleton className="h-7 w-7 rounded-full" />
                <Skeleton className="h-3 w-24 rounded" />
              </DataTable.Cell>
              <DataTable.Cell col="points" className="flex justify-end">
                <Skeleton className="h-3 w-10 rounded" />
              </DataTable.Cell>
            </DataTable.Row>
          ))
        ) : entries.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-ui text-fg-subtle">
              No scores yet — build your lineup for the active matchday.
            </p>
          </div>
        ) : (
          entries.map((entry, i) => (
            <DataTable.Row key={entry.userId} isLast={i === entries.length - 1}>
              <DataTable.Cell
                col="rank"
                className="text-ui font-medium"
                style={{ color: rankColor[entry.rank] ?? "rgba(190,197,204,0.25)" }}
              >
                {String(entry.rank).padStart(2, "0")}
              </DataTable.Cell>
              <DataTable.Cell col="player" className="flex items-center gap-3">
                <Avatar className="size-7 after:hidden">
                  <AvatarImage
                    src={entry.avatarUrl ?? undefined}
                    alt={entry.username}
                    style={{ outline: "1px solid rgba(255,255,255,0.06)" }}
                  />
                  <AvatarFallback className="border border-input bg-white/[0.04] text-[11px] font-medium text-text-2">
                    {(entry.displayName || entry.username)[0]?.toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <span className="text-ui text-text-2">{entry.displayName || entry.username}</span>
              </DataTable.Cell>
              <DataTable.Cell
                col="points"
                className="text-ui font-medium"
                style={{ color: entry.rank === 1 ? "var(--primary)" : "rgba(191,208,202,0.7)" }}
              >
                {entry.totalPoints.toFixed(1)}
              </DataTable.Cell>
            </DataTable.Row>
          ))
        )}
      </DataTable>

      {/* Danger zone — owner only */}
      {isOwner && (
        <div className="rounded-2xl border border-destructive/[0.16] bg-destructive/[0.03] p-6">
          <p className="mb-1 text-[10px] uppercase tracking-eyebrow text-destructive/[0.55]">Danger Zone</p>
          <div className="mt-3 flex items-center justify-between gap-4">
            <p className="text-meta text-fg-label">
              Permanently delete this league, its lineups, and all scores. This cannot be undone.
            </p>
            <AlertDialog
              onOpenChange={(open) => {
                if (open) {
                  setDeleteConfirmText("");
                  setDeleteError("");
                }
              }}
            >
              <AlertDialogTrigger render={<Button variant="destructive" className="shrink-0 rounded-xl text-meta" />}>
                Delete League
              </AlertDialogTrigger>
              <AlertDialogContent className="border-destructive-line">
                <div>
                  <p className="mb-1 text-[10px] uppercase tracking-eyebrow text-destructive/[0.55]">
                    This cannot be undone
                  </p>
                  <AlertDialogTitle className="mb-4 text-lg font-semibold tracking-tight text-foreground">
                    Delete "{leagueName}"?
                  </AlertDialogTitle>
                  <AlertDialogDescription className="mb-4 text-meta text-fg-label">
                    All members, lineups, and scores in this league will be permanently deleted. Type{" "}
                    <span className="font-mono text-foreground">{leagueName}</span> to confirm.
                  </AlertDialogDescription>
                  <Input
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleDelete()}
                    autoFocus
                    className="mb-4 rounded-xl border-destructive/[0.2] py-2.5"
                  />

                  {deleteError && (
                    <p className="mb-4 text-meta text-destructive-text-legacy" role="alert">
                      {deleteError}
                    </p>
                  )}

                  <div className="flex gap-3">
                    <AlertDialogCancel disabled={deleting} className="flex-1 rounded-xl border-input py-2.5">
                      Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={handleDelete}
                      disabled={deleting || deleteConfirmText !== leagueName}
                      className="flex-1 rounded-xl border-destructive/[0.3] bg-destructive/[0.12] py-2.5"
                    >
                      {deleting ? "Deleting…" : "Delete Permanently"}
                    </AlertDialogAction>
                  </div>
                </div>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      )}
    </div>
  );
}
