import { useState, useEffect, useCallback } from "react";

type LinkedAccount = {
  userId: string;
  gameId: string;
  platform: string;
  region: string;
  gameName: string;
  tagLine: string;
  puuid: string;
  lastSyncAt: number | null;
  linkedAt: number;
};

type PersonalMatch = {
  puuid: string;
  matchId: string;
  playedAt: number;
  durationSec: number;
  patch: string;
  queueId: number;
  championId: number;
  championName: string;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  stats: { cs?: number };
  rating: number | null;
};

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

const ROLE_LABELS: Record<string, string> = {
  MIDDLE: "MID",
  BOTTOM: "BOT",
  UTILITY: "SUPP",
};

const QUEUE_LABELS: Record<number, string> = {
  400: "Normal",
  420: "SoloQ",
  430: "Blind",
  440: "Flex",
  450: "ARAM",
  1700: "Arena",
  1900: "URF",
};

// Riot's championName differs from the Data Dragon file name in a few cases.
const DDRAGON_NAME_FIXES: Record<string, string> = {
  FiddleSticks: "Fiddlesticks",
};

// ddragon publishes one version per patch as "<major>.<minor>.1"; freshly shipped
// patches may lag a few hours, so callers fall back to the latest published version.
function ddragonVersion(patch: string, latestVersion: string | null): string | null {
  return patch ? `${patch.split(".").slice(0, 2).join(".")}.1` : latestVersion;
}

function ChampionIcon({
  championName,
  patch,
  win,
  latestVersion,
}: {
  championName: string;
  patch: string;
  win: boolean;
  latestVersion: string | null;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [broken, setBroken] = useState(false);

  const name = DDRAGON_NAME_FIXES[championName] ?? championName;
  const version = useFallback ? latestVersion : ddragonVersion(patch, latestVersion);

  const border = win ? "rgba(74,222,128,0.25)" : "rgba(248,113,113,0.25)";

  if (!version || broken) {
    return (
      <div className="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center border"
        style={{ background: win ? "rgba(74,222,128,0.08)" : "rgba(248,113,113,0.08)", borderColor: border }}>
        <span className="text-[13px] font-semibold uppercase" style={{ color: win ? "#86efac" : "#fca5a5" }}>
          {championName[0]?.toUpperCase()}
        </span>
      </div>
    );
  }

  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${name}.png`}
      alt={championName}
      title={championName}
      loading="lazy"
      className="w-10 h-10 shrink-0 rounded-lg border object-cover"
      style={{ borderColor: border }}
      onError={() => {
        if (!useFallback && latestVersion && latestVersion !== version) setUseFallback(true);
        else setBroken(true);
      }}
    />
  );
}

function ItemIcon({
  itemId,
  patch,
  latestVersion,
  size = 32,
}: {
  itemId: number;
  patch: string;
  latestVersion: string | null;
  size?: number;
}) {
  const [useFallback, setUseFallback] = useState(false);
  const [broken, setBroken] = useState(false);
  const version = useFallback ? latestVersion : ddragonVersion(patch, latestVersion);

  if (!version || broken) {
    return (
      <div className="shrink-0 rounded-md border"
        style={{ width: size, height: size, background: "rgba(255,255,255,0.03)", borderColor: "rgba(255,255,255,0.08)" }} />
    );
  }

  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/item/${itemId}.png`}
      alt={`Item ${itemId}`}
      loading="lazy"
      className="shrink-0 rounded-md border"
      style={{ width: size, height: size, borderColor: "rgba(255,255,255,0.08)" }}
      onError={() => {
        if (!useFallback && latestVersion && latestVersion !== version) setUseFallback(true);
        else setBroken(true);
      }}
    />
  );
}

type MatchBuild = {
  items: number[];
  itemEvents: { t: number; itemId: number }[];
};

/** Purchases made within the same shop visit cluster into one trip. */
function groupPurchases(events: { t: number; itemId: number }[], maxGapSec = 60): { t: number; itemIds: number[] }[] {
  const trips: { t: number; itemIds: number[] }[] = [];
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    const last = trips[trips.length - 1];
    if (last && e.t - last.t <= maxGapSec) last.itemIds.push(e.itemId);
    else trips.push({ t: e.t, itemIds: [e.itemId] });
  }
  return trips;
}

/**
 * Purchase history as a sequential chain of shop trips (op.gg style): each
 * trip is a tight grid of item icons with its game-time label underneath,
 * chained by "›" separators in a flex-wrap row so trips flow left to right
 * and wrap onto a new line once the row runs out of width.
 */
function PurchaseTimeline({
  events,
  durationSec,
  patch,
  latestVersion,
}: {
  events: { t: number; itemId: number }[];
  durationSec: number;
  patch: string;
  latestVersion: string | null;
}) {
  const trips = groupPurchases(events, Math.max(60, Math.round(durationSec * 0.05)));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {trips.map((trip, i) => (
        <div key={trip.t} className="flex items-center gap-2">
          {i > 0 && (
            <svg viewBox="0 0 16 16" fill="none" className="w-5 h-5 shrink-0" style={{ color: "rgba(190,197,204,0.3)" }}>
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          <div className="flex flex-col items-center gap-1.5 py-1">
            <div className="flex flex-wrap justify-center gap-1" style={{ maxWidth: 116 }}>
              {trip.itemIds.map((id, j) => (
                <ItemIcon key={`${id}-${j}`} itemId={id} patch={patch} latestVersion={latestVersion} size={34} />
              ))}
            </div>
            <span className="text-[12px] font-mono leading-none" style={{ color: "rgba(190,197,204,0.4)" }}>
              {Math.round(trip.t / 60)} min
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function RatingBadge({ rating }: { rating: number | null }) {
  if (rating === null) return null;

  const [color, background, borderColor] =
    rating >= 8
      ? ["#f2f1ec", "rgba(242,241,236,0.1)", "rgba(242,241,236,0.25)"]
      : rating >= 6.5
        ? ["#bfd0ca", "rgba(191,208,202,0.1)", "rgba(191,208,202,0.25)"]
        : rating >= 4.5
          ? ["rgba(210,213,216,0.65)", "rgba(210,213,216,0.05)", "rgba(210,213,216,0.14)"]
          : ["#d5b9cc", "rgba(213,185,204,0.1)", "rgba(213,185,204,0.25)"];

  return (
    <div className="shrink-0 rounded-lg border px-2.5 py-1 text-center" style={{ background, borderColor }}>
      <p className="text-[13px] font-mono font-semibold leading-none" style={{ color }}>
        {rating.toFixed(2)}
      </p>
      <p className="text-[9px] mt-0.5 uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
        Rating
      </p>
    </div>
  );
}

function MatchRow({ m, ddragonVersion: latestVersion }: { m: PersonalMatch; ddragonVersion: string | null }) {
  const [open, setOpen] = useState(false);
  const [build, setBuild] = useState<MatchBuild | null>(null);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && build === null) {
      try {
        const res = await fetch(`/api/me/matches/${m.matchId}`, { credentials: "include" });
        const data = await res.json();
        setBuild({ items: data.match?.items ?? [], itemEvents: data.match?.itemEvents ?? [] });
      } catch {
        setBuild({ items: [], itemEvents: [] });
      }
    }
  };

  return (
    <div className="rounded-2xl border"
      style={{
        background: m.win ? "rgba(74,222,128,0.04)" : "rgba(248,113,113,0.04)",
        borderColor: m.win ? "rgba(74,222,128,0.12)" : "rgba(248,113,113,0.12)",
        boxShadow: m.win ? "0 0 28px rgba(74,222,128,0.06)" : "0 0 28px rgba(248,113,113,0.06)",
      }}>
      <button type="button" onClick={toggle} className="flex w-full items-center gap-4 px-5 py-3 text-left">
        <ChampionIcon championName={m.championName} patch={m.patch} win={m.win} latestVersion={latestVersion} />
        {/* Champion */}
        <div className="flex-1 min-w-0">
          <p className="text-[14px] truncate" style={{ color: "#d2d5d8" }}>
            {m.championName}
            {m.role && (
              <span className="ml-2 text-[11px] uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
                {ROLE_LABELS[m.role] ?? m.role.toLowerCase()}
              </span>
            )}
          </p>
          <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {QUEUE_LABELS[m.queueId] ?? `Queue ${m.queueId}`} · {formatDuration(m.durationSec)} · patch {m.patch.split(".").slice(0, 2).join(".")}
          </p>
        </div>
        {/* KDA */}
        <div className="text-right shrink-0">
          <p className="text-[13px] font-mono" style={{ color: "#d2d5d8" }}>
            {m.kills}<span style={{ color: "rgba(210,213,216,0.25)" }}>/</span>
            <span style={{ color: "#d5b9cc" }}>{m.deaths}</span>
            <span style={{ color: "rgba(210,213,216,0.25)" }}>/</span>{m.assists}
          </p>
          <p className="text-[11px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            {m.stats?.cs ?? 0} CS · {formatRelative(m.playedAt)}
          </p>
        </div>
        <RatingBadge rating={m.rating} />
        <svg viewBox="0 0 16 16" fill="none"
          className={`w-4 h-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          style={{ color: "rgba(190,197,204,0.4)" }}>
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="border-t px-5 py-3 space-y-3" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
          {build === null ? (
            <div className="flex gap-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="w-8 h-8 rounded-md animate-pulse" style={{ background: "rgba(255,255,255,0.03)" }} />
              ))}
            </div>
          ) : (
            <>
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
                  Final build
                </p>
                {build.items.length === 0 ? (
                  <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>No build data for this match.</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {build.items.map((id, i) => (
                      <ItemIcon key={`${id}-${i}`} itemId={id} patch={m.patch} latestVersion={latestVersion} size={40} />
                    ))}
                  </div>
                )}
              </div>
              {build.itemEvents.length > 0 && (
                <div>
                  <p className="text-[11px] uppercase tracking-[0.14em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
                    Purchases
                  </p>
                  <PurchaseTimeline events={build.itemEvents} durationSec={m.durationSec} patch={m.patch} latestVersion={latestVersion} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function formatRelative(ts: number): string {
  const diff = Date.now() / 1000 - ts;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function formatDuration(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function LinkAccountForm({ onLinked }: { onLinked: () => void }) {
  const [gameName, setGameName] = useState("");
  const [tagLine, setTagLine] = useState("");
  const [platform, setPlatform] = useState("euw1");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/me/game-accounts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameName, tagLine, platform }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to link account");
        return;
      }
      onLinked();
    } catch {
      setError("Failed to link account");
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyle = {
    background: "rgba(255,255,255,0.03)",
    borderColor: "rgba(255,255,255,0.08)",
    color: "#d2d5d8",
  } as const;

  return (
    <form onSubmit={submit} className="rounded-2xl border p-6 space-y-4"
      style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
      <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.45)" }}>
        Link your Riot ID to track your solo queue matches.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={gameName}
          onChange={(e) => setGameName(e.target.value)}
          placeholder="Game name"
          required
          className="px-3.5 py-2 rounded-lg border text-[13px] outline-none w-44"
          style={inputStyle}
        />
        <span className="text-[15px]" style={{ color: "rgba(210,213,216,0.25)" }}>#</span>
        <input
          value={tagLine}
          onChange={(e) => setTagLine(e.target.value)}
          placeholder="Tag"
          required
          className="px-3.5 py-2 rounded-lg border text-[13px] outline-none w-24"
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
          {submitting ? "Linking…" : "Link account"}
        </button>
      </div>
      {error && <p className="text-[12px]" style={{ color: "#d5b9cc" }}>{error}</p>}
    </form>
  );
}

export function MePage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [matches, setMatches] = useState<PersonalMatch[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [ddragonVersion, setDdragonVersion] = useState<string | null>(null);

  useEffect(() => {
    fetch("https://ddragon.leagueoflegends.com/api/versions.json")
      .then((r) => r.json())
      .then((versions: string[]) => setDdragonVersion(versions[0] ?? null))
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    fetch("/api/me/game-accounts", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setAccounts(data.accounts ?? []))
      .catch(() => {});

    setMatchesLoading(true);
    fetch("/api/me/matches?limit=50", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setMatches(data.matches ?? []))
      .catch(() => {})
      .finally(() => setMatchesLoading(false));
  }, []);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        setLoggedIn(Boolean(data.user));
        if (data.user) load();
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, [load]);

  const triggerSync = async (platform: string) => {
    setSyncing(platform);
    try {
      await fetch(`/api/me/game-accounts/${platform}/sync`, {
        method: "POST",
        credentials: "include",
      });
      // The worker needs a moment to fetch and store; poll once after a delay.
      setTimeout(load, 20_000);
    } finally {
      setSyncing(null);
    }
  };

  if (!authChecked) {
    return <div className="h-40 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />;
  }

  if (!loggedIn) {
    return (
      <div className="rounded-2xl p-10 text-center border"
        style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
          Sign in with Discord to track your solo queue matches.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b pb-6" style={{ borderColor: "rgba(255,255,255,0.055)" }}>
        <p className="text-[10px] uppercase tracking-[0.18em] mb-2" style={{ color: "rgba(190,197,204,0.28)" }}>
          Solo Queue
        </p>
        <h1 className="text-2xl xl:text-3xl font-semibold tracking-tight" style={{ color: "#d2d5d8" }}>
          My Matches
        </h1>
      </div>

      {/* Linked accounts */}
      {accounts.length > 0 && (
        <div className="space-y-2">
          {accounts.map((a) => (
            <div key={`${a.gameId}-${a.platform}`}
              className="flex items-center justify-between rounded-2xl px-5 py-3.5 border"
              style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center border"
                  style={{ background: "rgba(191,208,202,0.08)", borderColor: "rgba(191,208,202,0.2)" }}>
                  <span className="text-[11px] font-semibold uppercase" style={{ color: "#bfd0ca" }}>
                    {a.gameName[0]?.toUpperCase()}
                  </span>
                </div>
                <div>
                  <p className="text-[14px]" style={{ color: "#d2d5d8" }}>
                    {a.gameName}
                    <span style={{ color: "rgba(210,213,216,0.3)" }}>#{a.tagLine}</span>
                  </p>
                  <p className="text-[11px] uppercase tracking-wide" style={{ color: "rgba(190,197,204,0.3)" }}>
                    {PLATFORMS.find((p) => p.id === a.platform)?.label ?? a.platform}
                    {a.lastSyncAt
                      ? ` · synced ${formatRelative(a.lastSyncAt)}`
                      : " · first sync pending"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => triggerSync(a.platform)}
                disabled={syncing === a.platform}
                className="text-[12px] px-3 py-1.5 rounded-lg border transition-all disabled:opacity-40"
                style={{
                  background: "rgba(191,208,202,0.06)",
                  borderColor: "rgba(191,208,202,0.18)",
                  color: "#bfd0ca",
                }}
              >
                {syncing === a.platform ? "Queued…" : "Sync now"}
              </button>
            </div>
          ))}
        </div>
      )}

      <LinkAccountForm onLinked={load} />

      {/* Match history */}
      {matchesLoading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 rounded-2xl animate-pulse" style={{ background: "rgba(255,255,255,0.02)" }} />
          ))}
        </div>
      ) : accounts.length > 0 && matches.length === 0 ? (
        <div className="rounded-2xl p-10 text-center border"
          style={{ background: "rgba(255,255,255,0.02)", borderColor: "rgba(255,255,255,0.055)" }}>
          <p className="text-[13px]" style={{ color: "rgba(190,197,204,0.3)" }}>
            No matches synced yet — the first sync runs within a few minutes of linking.
          </p>
        </div>
      ) : matches.length > 0 ? (
        <div className="space-y-2">
          {matches.map((m) => (
            <MatchRow key={m.matchId} m={m} ddragonVersion={ddragonVersion} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
