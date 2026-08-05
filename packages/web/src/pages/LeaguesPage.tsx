import { useState, useEffect, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";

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
      <PageHeader
        eyebrow="Compete"
        title="Leagues"
        action={
          <Dialog
            open={showCreate}
            onOpenChange={(open) => {
              setShowCreate(open);
              if (open) setCreateError("");
            }}
          >
            <DialogTrigger render={<Button className="rounded-xl" />}>Create League</DialogTrigger>
            <DialogContent showCloseButton={false} className="border-[rgba(255,255,255,0.09)]">
              <div>
                <p className="mb-1 text-eyebrow uppercase tracking-eyebrow text-fg-faint">New League</p>
                <DialogTitle className="mb-6 text-lg font-semibold leading-none tracking-tight text-foreground">
                  Create a private league
                </DialogTitle>

                <label className="mb-2 block text-label uppercase tracking-eyebrow-sm text-fg-label">
                  League name
                </label>
                <Input
                  type="text"
                  placeholder="My Fantasy League"
                  value={createName}
                  onChange={(e) => { setCreateName(e.target.value); setCreateError(""); }}
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                  autoFocus
                  className={cn(
                    "mb-5 rounded-xl py-2.5",
                    createError && "border-destructive/40",
                  )}
                />

                <label className="mb-2 block text-label uppercase tracking-eyebrow-sm text-fg-label">
                  Competitive league
                </label>
                <Select value={selectedLeagueId} onValueChange={(v) => v && setSelectedLeagueId(v)}>
                  <SelectTrigger className="mb-5 w-full rounded-xl py-2.5">
                    <SelectValue placeholder="Select a league">
                      {(value: string) => {
                        const selected = competitiveLeagues.find((l) => l.id === value);
                        return selected ? `${selected.name} (${selected.region})` : "Select a league";
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {competitiveLeagues.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name} ({l.region})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {createError && (
                  <p className="mb-4 text-meta text-destructive-foreground" role="alert">
                    {createError}
                  </p>
                )}

                <div className="flex gap-3">
                  <Button
                    variant="ghost"
                    className="flex-1 rounded-xl border-input py-2.5"
                    onClick={() => setShowCreate(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={handleCreate}
                    disabled={!createName.trim() || !selectedLeagueId || creating}
                    className="flex-1 rounded-xl bg-primary/10 border-primary/25 py-2.5"
                  >
                    {creating ? "Creating…" : "Create"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        }
      />

      {/* Join via code */}
      <div className="rounded-2xl border border-line bg-surface p-6">
        <p className="mb-4 text-label uppercase tracking-eyebrow-sm text-fg-faint">Join via invite code</p>
        <div className="flex gap-2">
          <Input
            type="text"
            placeholder="Enter code..."
            value={joinCode}
            onChange={(e) => { setJoinCode(e.target.value); setJoinError(""); }}
            onKeyDown={(e) => e.key === "Enter" && handleJoin()}
            className={cn("flex-1 rounded-xl py-2.5", joinError && "border-destructive/40")}
          />
          <Button variant="secondary" size="lg" onClick={handleJoin} disabled={!joinCode || joining}>
            {joining ? "Joining…" : "Join"}
          </Button>
        </div>
        {joinError && (
          <p className="mt-2 text-meta text-destructive-foreground" role="alert">
            {joinError}
          </p>
        )}
      </div>

      {/* League list */}
      <div className="space-y-2">
        <p className="mb-4 eyebrow">Your Leagues</p>

        {loading ? (
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-[72px] rounded-2xl bg-muted" />
            ))}
          </div>
        ) : leagues.length === 0 ? (
          <p className="py-4 text-ui text-fg-subtle">You haven't joined any leagues yet.</p>
        ) : (
          leagues.map((league) => (
            <Link
              key={league.id}
              to={`/leagues/${league.id}/leaderboard`}
              className="flex items-center justify-between rounded-2xl border border-line bg-surface p-5 transition-all duration-200"
            >
              <div className="flex items-center gap-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-secondary-line bg-secondary-tint">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-secondary">
                    {league.leagueSlug}
                  </span>
                </div>
                <div>
                  <p className="text-[14px] font-medium text-foreground">{league.name}</p>
                  <p className="mt-0.5 text-meta text-fg-muted">
                    {league.leagueName} · {league.type === "global" ? "Global" : "Private"} ·{" "}
                    {league.memberCount.toLocaleString()} member
                    {league.memberCount !== 1 ? "s" : ""}
                    {league.role === "owner" && (
                      <Badge
                        variant="tone"
                        style={{ "--tone": "#d5b9cc" } as CSSProperties}
                        className="ml-2 h-auto rounded-sm px-1.5 py-0.5 text-[10px] tracking-wide"
                      >
                        owner
                      </Badge>
                    )}
                  </p>
                </div>
              </div>
              <span className="text-sm text-[rgba(190,197,204,0.2)]">→</span>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
