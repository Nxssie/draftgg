import { useState, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";

type Player = {
  id: string;
  handle: string;
  position: string;
  currentTeamId: string | null;
  teamName: string | null;
  teamAcronym: string | null;
  teamRegion: string | null;
  imageUrl: string | null;
  price: number | null;
  previousPrice: number | null;
  avgPoints: number | null;
  gamesPlayed: number | null;
};

type SlotShape = { slotId: string; position: string; label: string };

const CAROUSEL_ARROW_STYLE = {
  background: "rgba(14,14,22,0.85)",
  borderColor: "rgba(255,255,255,0.1)",
  color: "#d2d5d8",
} as const;

/**
 * Horizontal player carousel: click-and-drag plus hover arrows — neither of
 * which are discoverable from overflow-x-auto alone.
 */
function PlayerCarousel({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startScrollLeft: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateEdges = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4);
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    updateEdges();

    const onScroll = () => updateEdges();
    const resizeObserver = new ResizeObserver(updateEdges);

    el.addEventListener("scroll", onScroll, { passive: true });
    resizeObserver.observe(el);

    return () => {
      el.removeEventListener("scroll", onScroll);
      resizeObserver.disconnect();
    };
  }, [children]);

  const onMouseDown = (e: React.MouseEvent) => {
    const el = scrollerRef.current;
    if (!el) return;
    dragRef.current = { startX: e.clientX, startScrollLeft: el.scrollLeft, moved: false };
    setIsDragging(true);
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const drag = dragRef.current;
    const el = scrollerRef.current;
    if (!drag || !el) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) drag.moved = true;
    el.scrollLeft = drag.startScrollLeft - dx;
  };

  const endDrag = () => {
    // A click fires right after mouseup on whatever card sits under the
    // cursor — suppress it once so dragging never triggers a player pick.
    if (dragRef.current?.moved) {
      suppressClickRef.current = true;
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const scrollByStep = (direction: 1 | -1) => {
    scrollerRef.current?.scrollBy({ left: direction * 220, behavior: "smooth" });
  };

  return (
    <div className="group relative">
      {canScrollLeft && (
        <button
          type="button"
          aria-label="Scroll left"
          onClick={() => scrollByStep(-1)}
          className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full border flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
          style={CAROUSEL_ARROW_STYLE}
        >
          ‹
        </button>
      )}
      <div
        ref={scrollerRef}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={endDrag}
        onMouseLeave={endDrag}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        className="flex gap-4 overflow-x-auto pt-2 pb-3 px-1 snap-x snap-mandatory select-none"
        style={{ scrollbarWidth: "thin", cursor: isDragging ? "grabbing" : "grab" }}
      >
        {children}
      </div>
      {canScrollRight && (
        <button
          type="button"
          aria-label="Scroll right"
          onClick={() => scrollByStep(1)}
          className="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full border flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
          style={CAROUSEL_ARROW_STYLE}
        >
          ›
        </button>
      )}
    </div>
  );
}

type RosterShape = {
  slots: SlotShape[];
  budget: number;
  maxPlayersPerTeam: number;
  captainMultiplier: number;
};

type SlotState = {
  slotId: string;
  playerId: string | null;
  priceAtLock: number;
  isCaptain: boolean;
};

type Matchday = {
  id: string;
  gameweekNumber: number;
  status: string;
  splitSlug: string;
  leagueName: string;
};

function PlayerAvatar({ player, size = 32 }: { player: { handle: string; imageUrl: string | null }; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = player.handle.slice(0, 2).toUpperCase();
  const showImage = player.imageUrl && !broken;

  return (
    <div
      className="relative shrink-0 rounded-full overflow-hidden border flex items-center justify-center"
      style={{
        width: size,
        height: size,
        background: "linear-gradient(160deg, rgba(213,185,204,0.12), rgba(191,208,202,0.1))",
        borderColor: "rgba(255,255,255,0.09)",
      }}
    >
      {showImage ? (
        <img
          src={player.imageUrl!}
          alt=""
          className="w-full h-full object-cover"
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : (
        <span
          className="text-[10px] font-semibold tracking-wide"
          style={{ color: "rgba(210,213,216,0.5)" }}
        >
          {initials}
        </span>
      )}
    </div>
  );
}

function PlayerCard({ player, onPick }: { player: Player; onPick: () => void }) {
  const trend =
    player.price !== null && player.previousPrice !== null
      ? player.price - player.previousPrice
      : 0;

  return (
    <button
      onClick={onPick}
      className="group shrink-0 snap-start w-[168px] min-h-[210px] rounded-2xl border p-5 flex flex-col items-center justify-between gap-3 text-center transition-all hover:-translate-y-1"
      style={{ background: "rgba(255,255,255,0.025)", borderColor: "rgba(255,255,255,0.06)" }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = "rgba(213,185,204,0.35)")}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "rgba(255,255,255,0.06)")}
    >
      <PlayerAvatar player={player} size={64} />
      <div className="min-w-0 w-full">
        <p className="text-[13px] font-medium truncate" style={{ color: "#d2d5d8" }}>
          {player.handle}
        </p>
        <p className="text-[11px] truncate" title={player.teamName ?? undefined} style={{ color: "rgba(190,197,204,0.35)" }}>
          {player.teamName ?? player.teamAcronym ?? "—"}
        </p>
      </div>
      <div
        className="w-full flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-mono text-[13px] border"
        style={{ background: "rgba(191,208,202,0.05)", borderColor: "rgba(191,208,202,0.12)", color: "rgba(191,208,202,0.75)" }}
      >
        {player.price ?? "—"}c
        {trend !== 0 && (
          <span className="text-[10px]" style={{ color: trend > 0 ? "#bfd0ca" : "#d5b9cc" }}>
            {trend > 0 ? "▲" : "▼"}
          </span>
        )}
      </div>
      <div className="w-full flex justify-between text-[10px]" style={{ color: "rgba(190,197,204,0.3)" }}>
        <span>
          {player.avgPoints !== null ? `${Number(player.avgPoints).toFixed(1)} avg pts` : "no stats"}
        </span>
        <span>{player.gamesPlayed !== null ? `${player.gamesPlayed} gw` : ""}</span>
      </div>
    </button>
  );
}

export function LineupPage() {
  const { leagueId, matchdayId } = useParams<{ leagueId: string; matchdayId: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [rosterShape, setRosterShape] = useState<RosterShape | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [slots, setSlots] = useState<SlotState[]>([]);
  const [lineupId, setLineupId] = useState<string | null>(null);
  const [lineupStatus, setLineupStatus] = useState<string | null>(null);
  const [gameweekNumber, setGameweekNumber] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [locking, setLocking] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("");
  const [matchdays, setMatchdays] = useState<Matchday[]>([]);

  useEffect(() => {
    if (!leagueId || !matchdayId) return;

    async function load() {
      const leagueRes = await fetch(`/api/leagues/${leagueId}`, { credentials: "include" });
      const { league } = await leagueRes.json();
      const gId: string = league?.gameId;
      const competitiveLeagueId: string = league?.leagueId;
      if (!gId || !competitiveLeagueId) { setLoading(false); return; }

      const [gamesData, playersData, lineupsData, matchdayData, allMdData] = await Promise.all([
        fetch("/api/games", { credentials: "include" }).then((r) => r.json()),
        fetch(`/api/games/${gId}/players?matchdayId=${matchdayId}&leagueId=${competitiveLeagueId}`, { credentials: "include" }).then((r) => r.json()),
        fetch(`/api/lineups?leagueId=${leagueId}&matchdayId=${matchdayId}`, { credentials: "include" }).then((r) => r.json()),
        fetch(`/api/matchdays/${matchdayId}`, { credentials: "include" }).then((r) => r.json()),
        fetch(`/api/games/${gId}/matchdays?status=draft,open,locked&leagueId=${competitiveLeagueId}`, { credentials: "include" }).then((r) => r.json()),
      ]);

      const game = (gamesData.games as Array<{ id: string; rosterShape: RosterShape }>).find((g) => g.id === gId);
      const shape = game?.rosterShape ?? null;
      setRosterShape(shape);
      setPlayers(playersData.players ?? []);
      setGameweekNumber(matchdayData.matchday?.gameweekNumber ?? null);
      setMatchdays(
        (allMdData.matchdays ?? []).filter(
          (md: Matchday) => md.status === "draft" || md.status === "open" || md.status === "locked",
        ),
      );

      const existing = lineupsData.lineups?.[0];
      if (existing && shape) {
        setLineupId(existing.id);
        setLineupStatus(existing.status);
        setSlots(
          shape.slots.map((s: SlotShape) => {
            const es = existing.slots.find((x: SlotState) => x.slotId === s.slotId);
            return { slotId: s.slotId, playerId: es?.playerId ?? null, priceAtLock: es?.priceAtLock ?? 0, isCaptain: es?.isCaptain ?? false };
          }),
        );
      } else if (shape) {
        setSlots(shape.slots.map((s: SlotShape) => ({ slotId: s.slotId, playerId: null, priceAtLock: 0, isCaptain: false })));
      }

      setSearch("");
      setRegionFilter("");
      setTeamFilter("");
      setLoading(false);
    }

    load().catch((err) => { console.error(err); setLoading(false); });
  }, [leagueId, matchdayId]);

  function assignPlayer(slotId: string, playerId: string | null) {
    const player = playerId ? players.find((p) => p.id === playerId) : null;
    setSlots((prev) =>
      prev.map((s) =>
        s.slotId === slotId
          ? { ...s, playerId, priceAtLock: player?.price ?? 0, isCaptain: playerId ? s.isCaptain : false }
          : s,
      ),
    );
  }

  function toggleCaptain(slotId: string) {
    setSlots((prev) => prev.map((s) => ({ ...s, isCaptain: s.slotId === slotId ? !s.isCaptain : false })));
  }

  function getAvailable(position: string): Player[] {
    if (!rosterShape) return [];
    const usedIds = new Set(slots.map((s) => s.playerId).filter(Boolean));
    const teamCounts = new Map<string, number>();
    for (const slot of slots) {
      const p = players.find((p) => p.id === slot.playerId);
      if (p?.currentTeamId) teamCounts.set(p.currentTeamId, (teamCounts.get(p.currentTeamId) ?? 0) + 1);
    }
    return players.filter((p) => {
      if (p.position !== position) return false;
      if (usedIds.has(p.id)) return false;
      if (p.price !== null && p.price > remaining) return false;
      const count = teamCounts.get(p.currentTeamId ?? "") ?? 0;
      if (count >= rosterShape.maxPlayersPerTeam) return false;
      if (regionFilter && p.teamRegion !== regionFilter) return false;
      if (teamFilter && p.currentTeamId !== teamFilter) return false;
      if (search && !p.handle.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }

  async function handleSave() {
    if (saving || !rosterShape) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/lineups", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leagueId, matchdayId, slots }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save lineup");
      } else {
        setLineupId(data.lineupId);
        setLineupStatus("draft");
      }
    } catch {
      setError("Network error");
    } finally {
      setSaving(false);
    }
  }

  async function handleLock() {
    if (locking || !lineupId) return;
    setLocking(true);
    setError("");
    try {
      const res = await fetch(`/api/lineups/${lineupId}/lock`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to lock lineup");
      } else {
        setLineupStatus("locked");
      }
    } catch {
      setError("Network error");
    } finally {
      setLocking(false);
    }
  }

  const currentMatchday = matchdays.find((md) => md.id === matchdayId);

  const regions = [...new Set(players.map((p) => p.teamRegion).filter(Boolean))].sort() as string[];
  const teams = [...new Map(
    players
      .filter((p) => !regionFilter || p.teamRegion === regionFilter)
      .filter((p) => p.currentTeamId)
      .map((p) => [p.currentTeamId as string, p.teamAcronym ?? p.teamName ?? p.currentTeamId!]),
  ).entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const totalSpend = slots.reduce((sum, s) => sum + s.priceAtLock, 0);
  const remaining = (rosterShape?.budget ?? 0) - totalSpend;
  const isOverBudget = remaining < 0;
  const isComplete = slots.every((s) => s.playerId !== null);
  const hasCaptain = slots.some((s) => s.isCaptain);
  const isLocked = lineupStatus === "locked" || lineupStatus === "scored";

  if (loading) {
    return (
      <div className="space-y-10">
        <div className="h-12 w-48 rounded-xl animate-pulse" style={{ background: "rgba(255,255,255,0.04)" }} />
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.03)" }} />
          ))}
        </div>
      </div>
    );
  }

  if (!rosterShape) {
    return <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.4)" }}>League or matchday not found.</p>;
  }

  return (
    <div className="space-y-10">
      {/* Header */}
      <div
        className="flex items-end justify-between border-b pb-6"
        style={{ borderColor: "rgba(255,255,255,0.055)" }}
      >
        <div>
          <Link
            to={`/leagues/${leagueId}/leaderboard`}
            className="text-[12px] transition-colors"
            style={{ color: "rgba(190,197,204,0.3)" }}
          >
            ← League
          </Link>
          <h1
            className="text-2xl xl:text-3xl font-semibold tracking-tight mt-2"
            style={{ color: "#d2d5d8" }}
          >
            Build Lineup
          </h1>
          <p className="text-[12px] mt-0.5" style={{ color: "rgba(190,197,204,0.35)" }}>
            {currentMatchday
              ? `${currentMatchday.leagueName} · ${currentMatchday.splitSlug} · Gameweek ${currentMatchday.gameweekNumber}`
              : gameweekNumber !== null
                ? `Gameweek ${gameweekNumber}`
                : "Matchday"}
            {isLocked && (
              <span
                className="ml-2 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wide border"
                style={{ background: "rgba(191,208,202,0.07)", borderColor: "rgba(191,208,202,0.18)", color: "#bfd0ca" }}
              >
                locked
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Matchday selector */}
          {matchdays.length > 1 && (
            <select
              value={matchdayId}
              onChange={(e) => navigate(`/leagues/${leagueId}/lineup/${e.target.value}`)}
              className="rounded-xl px-3 py-2 text-[12px] border focus:outline-none appearance-none cursor-pointer"
              style={{
                background: "rgba(255,255,255,0.03)",
                borderColor: "rgba(255,255,255,0.07)",
                color: "#bec5cc",
              }}
            >
              {matchdays.map((md) => (
                <option key={md.id} value={md.id} style={{ background: "#0e0e16", color: "#bec5cc" }}>
                  {md.splitSlug} · GW{md.gameweekNumber} — {md.status}
                </option>
              ))}
            </select>
          )}

          <div
            className="flex items-center gap-2 px-4 py-2 rounded-xl border text-[13px] font-mono"
            style={{
              background: isOverBudget ? "rgba(213,185,204,0.06)" : "rgba(255,255,255,0.03)",
              borderColor: isOverBudget ? "rgba(213,185,204,0.2)" : "rgba(255,255,255,0.07)",
            }}
          >
            <span style={{ color: isOverBudget ? "#d5b9cc" : "#d2d5d8" }}>{remaining}</span>
            <span style={{ color: "rgba(190,197,204,0.25)" }}>/</span>
            <span style={{ color: "rgba(190,197,204,0.4)" }}>{rosterShape.budget}</span>
            <span className="text-[11px] ml-1" style={{ color: "rgba(190,197,204,0.25)" }}>credits</span>
          </div>
        </div>
      </div>

      {/* Slots */}
      <div className="space-y-2">
        {rosterShape.slots.map((shape) => {
          const slot = slots.find((s) => s.slotId === shape.slotId)!;
          const selected = slot?.playerId ? players.find((p) => p.id === slot.playerId) : null;
          const available = getAvailable(shape.position);

          return (
            <div
              key={shape.slotId}
              className="rounded-2xl border overflow-hidden"
              style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}
            >
              <div className="flex items-center justify-between px-5 py-4">
                <div className="flex items-center gap-4">
                  <span
                    className="text-[10px] uppercase tracking-[0.15em] w-12 shrink-0"
                    style={{ color: "rgba(190,197,204,0.28)" }}
                  >
                    {shape.label}
                  </span>
                  {selected ? (
                    <div className="flex items-center gap-3">
                      <PlayerAvatar player={selected} size={36} />
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium" style={{ color: "#d2d5d8" }}>
                          {selected.handle}
                        </span>
                        <span className="text-[12px]" style={{ color: "rgba(190,197,204,0.35)" }}>
                          {selected.teamAcronym ?? selected.teamName ?? ""}
                        </span>
                        {selected.price !== null && (
                          <span className="text-[11px] font-mono ml-1" style={{ color: "rgba(191,208,202,0.55)" }}>
                            {selected.price}c
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <span className="text-[13px]" style={{ color: "rgba(190,197,204,0.2)" }}>
                      — empty
                    </span>
                  )}
                </div>

                {selected && !isLocked && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => toggleCaptain(shape.slotId)}
                      className="text-[11px] px-2.5 py-1 rounded-lg border transition-all"
                      style={
                        slot.isCaptain
                          ? { background: "rgba(242,241,236,0.07)", borderColor: "rgba(242,241,236,0.18)", color: "#f2f1ec" }
                          : { background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.07)", color: "rgba(190,197,204,0.3)" }
                      }
                    >
                      {slot.isCaptain ? "★ Captain" : "Captain"}
                    </button>
                    <button
                      onClick={() => assignPlayer(shape.slotId, null)}
                      className="text-[12px] px-1 transition-colors"
                      style={{ color: "rgba(190,197,204,0.25)" }}
                    >
                      ×
                    </button>
                  </div>
                )}

                {selected && isLocked && slot.isCaptain && (
                  <span
                    className="text-[11px] px-2.5 py-1 rounded-lg border"
                    style={{ background: "rgba(242,241,236,0.07)", borderColor: "rgba(242,241,236,0.18)", color: "#f2f1ec" }}
                  >
                    ★ Captain
                  </span>
                )}
              </div>

              {!selected && !isLocked && (
                <div className="px-5 pb-4">
                  {/* Filters */}
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <input
                      type="text"
                      placeholder="Search players…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="flex-1 min-w-[140px] rounded-xl px-3.5 py-2 text-[12px] border focus:outline-none transition-colors"
                      style={{
                        background: "rgba(255,255,255,0.03)",
                        borderColor: "rgba(255,255,255,0.06)",
                        color: "#bec5cc",
                      }}
                    />
                    {regions.length > 1 && (
                      <select
                        value={regionFilter}
                        onChange={(e) => { setRegionFilter(e.target.value); setTeamFilter(""); }}
                        className="rounded-xl px-3 py-2 text-[12px] border focus:outline-none appearance-none cursor-pointer"
                        style={{ background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.06)", color: "#bec5cc" }}
                      >
                        <option value="" style={{ background: "#0e0e16" }}>All regions</option>
                        {regions.map((r) => (
                          <option key={r} value={r} style={{ background: "#0e0e16" }}>{r}</option>
                        ))}
                      </select>
                    )}
                    {teams.length > 1 && (
                      <select
                        value={teamFilter}
                        onChange={(e) => setTeamFilter(e.target.value)}
                        className="rounded-xl px-3 py-2 text-[12px] border focus:outline-none appearance-none cursor-pointer"
                        style={{ background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.06)", color: "#bec5cc" }}
                      >
                        <option value="" style={{ background: "#0e0e16" }}>All teams</option>
                        {teams.map(([id, label]) => (
                          <option key={id} value={id} style={{ background: "#0e0e16" }}>{label}</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <PlayerCarousel>
                    {available.length > 0 ? (
                      available.map((player) => (
                        <PlayerCard
                          key={player.id}
                          player={player}
                          onPick={() => assignPlayer(shape.slotId, player.id)}
                        />
                      ))
                    ) : (
                      <span className="text-[12px]" style={{ color: "rgba(190,197,204,0.22)" }}>
                        {players.filter((p) => p.position === shape.position).length === 0
                          ? "No players in catalog — run roster sync"
                          : "No players match these filters"}
                      </span>
                    )}
                  </PlayerCarousel>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Actions */}
      {!isLocked && (
        <div className="flex items-center justify-between">
          <div>
            {error && (
              <p className="text-[12px]" style={{ color: "rgba(255,120,120,0.8)" }}>
                {error}
              </p>
            )}
          </div>
          <div className="flex gap-3">
            <button
              onClick={handleSave}
              disabled={saving || !isComplete || isOverBudget}
              className="px-5 py-2.5 rounded-xl text-[13px] border transition-all disabled:opacity-25 disabled:cursor-not-allowed"
              style={{
                background: "rgba(255,255,255,0.04)",
                borderColor: "rgba(255,255,255,0.08)",
                color: "rgba(210,213,216,0.7)",
              }}
            >
              {saving ? "Saving…" : lineupId ? "Update Draft" : "Save Draft"}
            </button>
            <button
              onClick={handleLock}
              disabled={locking || !lineupId || !isComplete || !hasCaptain || isOverBudget}
              className="px-6 py-2.5 rounded-xl text-[13px] font-medium border transition-all disabled:opacity-25 disabled:cursor-not-allowed"
              style={{
                background: "rgba(213,185,204,0.1)",
                borderColor: "rgba(213,185,204,0.22)",
                color: "#d5b9cc",
              }}
            >
              {locking ? "Locking…" : "Lock Lineup"}
            </button>
          </div>
        </div>
      )}

      {isLocked && (
        <div
          className="rounded-2xl p-5 border text-center"
          style={{ background: "rgba(191,208,202,0.04)", borderColor: "rgba(191,208,202,0.12)" }}
        >
          <p className="text-[13px]" style={{ color: "#bfd0ca" }}>
            Lineup locked · {totalSpend}c spent
          </p>
        </div>
      )}
    </div>
  );
}
