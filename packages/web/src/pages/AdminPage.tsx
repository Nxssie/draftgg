import { useState, useEffect } from "react";
import { useDdragonVersion } from "@/components/RiotIcons";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";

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
    return <Skeleton className="h-40 rounded-2xl bg-surface" />;
  }

  if (!isAdmin) {
    return <EmptyState>This page is restricted to admins.</EmptyState>;
  }

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Admin" title="Ranked Leaderboard" />

      <form onSubmit={submit} className="rounded-2xl border border-line bg-surface p-6 space-y-4">
        <p className="text-ui text-[rgba(190,197,204,0.45)]">
          Add a summoner to the ranked leaderboard without them linking an account. The import resolves the
          Riot ID and snapshots their league-v4 standings.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            value={riotId}
            onChange={(e) => setRiotId(e.target.value)}
            placeholder="GameName#Tag"
            required
            className="w-52 font-mono"
          />
          <Select value={platform} onValueChange={(v) => v && setPlatform(v)}>
            <SelectTrigger>
              <SelectValue>{(value: string) => platformLabel(value)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {PLATFORMS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Importing…" : "Import player"}
          </Button>
        </div>
        {error && (
          <p className="text-meta text-destructive-foreground" role="alert">
            {error}
          </p>
        )}
      </form>

      {result && (
        <div className="rounded-2xl border border-line bg-surface p-6 space-y-4">
          <p className="text-ui text-foreground">
            <span className="mr-2 text-[10px] uppercase tracking-wide text-fg-faint">
              {result.created ? "New" : "Already tracked"}
            </span>
            {result.user?.displayName}
            {result.account && (
              <span className="text-[rgba(210,213,216,0.3)]">
                {" "}#{result.account.tagLine} · {result.account.platform.toUpperCase()} · {result.account.region}
              </span>
            )}
          </p>
          {result.standings && result.standings.length === 0 ? (
            <p className="text-ui text-fg-subtle">
              No ranked entries this split — the player won't appear on the leaderboard.
            </p>
          ) : (
            <div className="space-y-1.5">
              {result.standings?.map((s) => (
                <div
                  key={s.queueType}
                  className="flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-2.5"
                >
                  <p className="text-meta uppercase tracking-wide text-fg-label">
                    {s.queueType === "RANKED_SOLO_5x5" ? "Solo/Duo" : "Flex"}
                  </p>
                  <p className="text-ui font-mono text-foreground">
                    {s.tier} {s.rank} · {s.leaguePoints} LP
                  </p>
                  <p className="text-meta font-mono text-fg-label">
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
          <p className="eyebrow">Tracked players</p>
          <p className="text-label text-fg-subtle">{players.length} tracked</p>
        </div>
        {playersLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 rounded-2xl bg-surface" />
            ))}
          </div>
        ) : players.length === 0 ? (
          <EmptyState className="p-8">No tracked players yet — import one above.</EmptyState>
        ) : (
          <div className="space-y-2">
            {players.map((p) => (
              <div
                key={p.puuid}
                className="flex items-center justify-between rounded-2xl border border-line bg-surface px-5 py-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar className="size-8 after:hidden">
                    {p.profileIconId && ddragonVersion && (
                      <AvatarImage
                        src={`https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/profileicon/${p.profileIconId}.png`}
                        alt={p.gameName}
                        style={{ outline: "1px solid rgba(213,185,204,0.2)" }}
                      />
                    )}
                    <AvatarFallback className="border border-primary-line bg-primary-tint text-[11px] font-medium text-primary">
                      {p.gameName[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="text-[14px] truncate text-foreground">
                      {p.displayName}
                      <span className="text-[rgba(210,213,216,0.3)]">#{p.tagLine}</span>
                    </p>
                    <p className="text-label text-fg-subtle">
                      {platformLabel(p.platform)}
                      {p.standings.length > 0
                        ? ` · ${p.standings[0].tier} ${p.standings[0].rank} ${p.standings[0].leaguePoints} LP`
                        : " · unranked this split"}
                    </p>
                  </div>
                </div>

                <AlertDialog>
                  <AlertDialogTrigger render={<Button variant="destructive" size="xs" className="shrink-0" />}>
                    Remove
                  </AlertDialogTrigger>
                  <AlertDialogContent className="border-destructive-line">
                    <div>
                      <AlertDialogTitle className="mb-4 text-lg font-semibold tracking-tight text-foreground">
                        Remove {p.displayName}?
                      </AlertDialogTitle>
                      <AlertDialogDescription className="mb-4 text-meta text-fg-label">
                        This stops tracking <span className="font-mono text-foreground">{p.gameName}#{p.tagLine}</span>{" "}
                        on the ranked leaderboard. It can be re-imported later.
                      </AlertDialogDescription>
                      <div className="flex gap-3">
                        <AlertDialogCancel className="flex-1 rounded-xl border-input py-2.5">Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          onClick={() => removePlayer(p)}
                          className="flex-1 rounded-xl py-2.5"
                        >
                          Remove
                        </AlertDialogAction>
                      </div>
                    </div>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
