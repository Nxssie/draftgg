import { useEffect, useMemo, useState } from "react";
import { useDdragonVersion } from "@/components/RiotIcons";
import { TIER_COLORS } from "@/lib/tiers";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

export type LiveGameParticipant = {
  puuid: string;
  gameName: string;
  tagLine: string;
  summonerName: string;
  profileIconId: number | null;
  championId: number;
  championName: string;
  teamId: number;
  role: string;
  spell1Id: number;
  spell2Id: number;
  perks?: { perkIds: number[]; perkStyle: number; perkSubStyle: number };
  isBot: boolean;
};

export type RankedStanding = {
  queueType: string;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
};

// Last ranked match of a tracked participant — the stand-in for in-game
// KDA/CS/gold, which Riot's public spectator API does not expose live.
export type LastMatchStats = {
  championId: number;
  championName: string;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  goldEarned: number;
  win: boolean;
  playedAt: number;
  queueId: number;
  durationSec: number;
  onChampion: boolean;
};

export type LiveGame = {
  gameId: string;
  platformId: string;
  gameStartTime: number;
  gameLengthSec: number;
  gameQueueConfigId: number;
  gameMode: string;
  mapId: number;
  participants: LiveGameParticipant[];
  bannedChampions: { championId: number; teamId: number; pickTurn: number }[];
  observers: { encryptionKey: string };
};

// Real result of a just-ended live game, from the /live-game/result endpoint
// (match-v5, addressed by the spectator gameId). Only the fields the panel
// renders — the full matchup lands in Match History after the next sync.
export type FinishedGameParticipant = {
  puuid: string;
  gameName: string;
  tagLine: string;
  championName: string;
  teamId: number;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
};

export type FinishedGameResult = {
  matchId: string;
  durationSec: number;
  participants: FinishedGameParticipant[];
};

// match-v5 queueId → league-v4 queueType, mirroring game-lol's
// LOL_RANKED_QUEUE_MATCH_IDS — the badge shown per participant picks the
// standing for the queue the live game belongs to.
const QUEUE_ID_TO_TYPE: Record<number, string> = {
  420: "RANKED_SOLO_5x5",
  440: "RANKED_FLEX_SR",
};

const QUEUE_LABELS: Record<number, string> = {
  400: "Normal Draft",
  420: "Ranked Solo/Duo",
  430: "Normal Blind",
  440: "Ranked Flex",
  450: "ARAM",
  460: "ARAM",
  470: "Ranked Flex",
  480: "Swiftplay",
  490: "Quickplay",
  700: "Clash",
  720: "ARAM Clash",
  900: "ARURF",
  1010: "Arena",
  1020: "Arena",
  1700: "Arena",
};

// ── Data Dragon lookups, cached per version at module level so both pages
// (search + player detail) share one fetch instead of duplicating it ──

type DdragonData = {
  championNames: Record<string, string>;
  spellIcons: Record<string, string>;
  perkIcons: Record<string, string>;
  styleIcons: Record<string, string>;
};

// Shared with the Ranked page's "Live now" widget, which only needs champion
// names — same module-level cache, no duplicate ddragon fetches.
export type { DdragonData };

const ddragonCache = new Map<string, DdragonData | null>();

function loadDdragon(version: string): Promise<DdragonData | null> {
  if (ddragonCache.has(version)) return Promise.resolve(ddragonCache.get(version) ?? null);

  const base = `https://ddragon.leagueoflegends.com/cdn/${version}`;
  const promise = Promise.all([
    fetch(`${base}/data/en_US/champion.json`).then((r) => r.json()),
    fetch(`${base}/data/en_US/summoner.json`).then((r) => r.json()),
    fetch(`${base}/data/en_US/runesReforged.json`).then((r) => r.json()),
  ])
    .then(([champs, spells, runes]) => {
      const championNames: Record<string, string> = {};
      for (const [id, c] of Object.entries(champs.data as Record<string, { name: string; key: string }>)) {
        championNames[c.key] = c.name;
      }
      const spellIcons: Record<string, string> = {};
      for (const [, s] of Object.entries(spells.data as Record<string, { id: string; image: { full: string } }>)) {
        spellIcons[s.id] = `${base}/img/spell/${s.image.full}`;
      }
      const perkIcons: Record<string, string> = {};
      const styleIcons: Record<string, string> = {};
      for (const tree of runes as { id: number; icon: string; slots: { runes: { id: number; icon: string }[] }[] }[]) {
        styleIcons[tree.id] = `${base}/img/${tree.icon}`;
        for (const slot of tree.slots) {
          for (const rune of slot.runes) perkIcons[rune.id] = `${base}/img/${rune.icon}`;
        }
      }
      return { championNames, spellIcons, perkIcons, styleIcons };
    })
    .catch(() => null);

  promise.then((data) => ddragonCache.set(version, data));
  return promise;
}

export function useDdragonData(version: string | null): DdragonData | null {  const [data, setData] = useState<DdragonData | null>(null);
  useEffect(() => {
    if (!version) return;
    let cancelled = false;
    loadDdragon(version).then((d) => {
      if (!cancelled) setData(d);
    });
    return () => {
      cancelled = true;
    };
  }, [version]);
  return data;
}

// ── Live ranks (league-v4, one call per participant, cached 15 min on the
// server) — fetched once per game, not per 30s poll, so the panel can label
// all 10 players without stalling the live refresh. Module-level dedupe so a
// remount or both pages showing the same game share one request. ──
const liveRanksFetches = new Map<string, Promise<Record<string, RankedStanding[]>>>();

function fetchLiveRanks(
  gameId: string,
  platformId: string,
  puuids: string[],
): Promise<Record<string, RankedStanding[]>> {
  const key = `${gameId}:${platformId}:${puuids.slice().sort().join(",")}`;
  const existing = liveRanksFetches.get(key);
  if (existing) return existing;

  const promise = fetch(
    `/api/leaderboards/ranked/live-ranks?gameId=${encodeURIComponent(gameId)}&platform=${encodeURIComponent(
      platformId.toLowerCase(),
    )}&puuids=${encodeURIComponent(puuids.join(","))}`,
  )
    .then((r) => r.json())
    .then((d) => (d.ranks ?? {}) as Record<string, RankedStanding[]>)
    .catch(() => ({}));

  liveRanksFetches.set(key, promise);
  // Drop the entry after a minute so a later visit to the same game can
  // refresh (the server cache already bounds the Riot cost).
  promise.finally(() => setTimeout(() => liveRanksFetches.delete(key), 60_000));
  return promise;
}

function useLiveRanks(
  gameId: string | null,
  platformId: string | null,
  puuids: string[],
): Record<string, RankedStanding[]> | null {
  const [ranks, setRanks] = useState<Record<string, RankedStanding[]> | null>(null);
  const key = puuids.slice().sort().join(",");
  useEffect(() => {
    if (!gameId || !platformId || key.length === 0) return;
    let cancelled = false;
    fetchLiveRanks(gameId, platformId, key.split(",")).then((r) => {
      if (!cancelled) setRanks(r);
    });
    return () => {
      cancelled = true;
    };
  }, [gameId, platformId, key]);
  return ranks;
}

// ── Live clock — recomputed from gameStartTime every second, so the panel
// stays fresh without a refetch of the whole live game ──
function useElapsedSec(gameStartTime: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);
  return Math.max(0, Math.floor((now - gameStartTime) / 1000));
}

export function fmtDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Compact rank chip — the full TierBadge emblem is too tall for a 5-row team
// list, so participants get the tier color + text instead.
function RankChip({ standing }: { standing: RankedStanding | undefined }) {
  if (!standing) return null;
  const color = TIER_COLORS[standing.tier.toUpperCase()] ?? "rgba(190,197,204,0.5)";
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-default" />}>
        <span className="text-[10px] font-mono leading-none" style={{ color }}>
          {standing.tier} {standing.rank} · {standing.leaguePoints} LP
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {standing.wins}W – {standing.losses}L · {standing.queueType}
      </TooltipContent>
    </Tooltip>
  );
}

function RoleLabel({ role }: { role: string }) {
  const short: Record<string, string> = { TOP: "Top", JUNGLE: "Jg", MIDDLE: "Mid", BOTTOM: "Bot", SUPPORT: "Sup" };
  return <span className="text-[9px] uppercase tracking-wider text-fg-ghost">{short[role] ?? role}</span>;
}

function ChampionSquare({
  championId,
  name,
  version,
  broken,
  onError,
  size = 40,
}: {
  championId: number;
  name: string;
  version: string;
  broken: boolean;
  onError: () => void;
  size?: number;
}) {
  if (!name || broken) {
    return (
      <div
        className="shrink-0 rounded-lg border border-line-strong bg-white/[0.03] flex items-center justify-center text-[12px] font-semibold text-fg-muted"
        style={{ width: size, height: size }}
      >
        {championId ? `#${championId}` : "?"}
      </div>
    );
  }
  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${name}.png`}
      alt={name}
      title={name}
      loading="lazy"
      className="shrink-0 rounded-lg border border-line-strong object-cover"
      style={{ width: size, height: size }}
      onError={onError}
    />
  );
}

function ParticipantRow({
  p,
  knownRank,
  lastStats,
  version,
  data,
}: {
  p: LiveGameParticipant;
  knownRank: RankedStanding | undefined;
  lastStats: LastMatchStats | undefined;
  version: string;
  data: DdragonData | null;
}) {
  const championName = p.championName || data?.championNames[String(p.championId)] || "";
  const [champBroken, setChampBroken] = useState(false);
  const [spellBroken, setSpellBroken] = useState(false);

  const spellIds = [p.spell1Id, p.spell2Id].filter((id) => id > 0);
  const keystoneId = p.perks?.perkIds?.[0];

  // Label stands in for the live stats Riot does not expose; the tooltip
  // says exactly where they come from so nobody reads them as in-game.
  const statsTitle = lastStats
    ? `${lastStats.win ? "Win" : "Loss"} · ${lastStats.onChampion ? `last ranked game on ${lastStats.championName}` : "last ranked game"} · ${new Date(lastStats.playedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
    : undefined;

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <ChampionSquare
        championId={p.championId}
        name={championName}
        version={version}
        broken={champBroken}
        onError={() => setChampBroken(true)}
        size={34}
      />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <p className="text-[12px] truncate text-foreground">
            {p.gameName || p.summonerName}
            {p.tagLine && <span className="text-[rgba(210,213,216,0.3)]">#{p.tagLine}</span>}
          </p>
          {p.isBot && <span className="text-[9px] uppercase tracking-wide text-fg-ghost shrink-0">bot</span>}
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <RoleLabel role={p.role} />
          {championName && <span className="text-[10px] truncate text-fg-subtle">{championName}</span>}
          <RankChip standing={knownRank} />
        </div>
        {lastStats && (
          <div
            className="flex items-center gap-1.5 font-mono text-[10px] text-fg-subtle"
            title={statsTitle}
          >
            <span style={{ color: lastStats.win ? "#86efac" : "#fca5a5" }}>
              {lastStats.kills}
              <span className="text-fg-glyph">/</span>
              <span className="text-primary">{lastStats.deaths}</span>
              <span className="text-fg-glyph">/</span>
              {lastStats.assists}
            </span>
            <span className="text-fg-glyph">·</span>
            <span>{lastStats.cs} cs</span>
            <span className="text-fg-glyph">·</span>
            <span>{(lastStats.goldEarned / 1000).toFixed(1)}k</span>
            <span className="text-fg-ghost">· last ranked</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {spellIds.map((id) =>
          data?.spellIcons[String(id)] && !spellBroken ? (
            <img
              key={id}
              src={data.spellIcons[String(id)]}
              alt={`Spell ${id}`}
              title={`Spell ${id}`}
              loading="lazy"
              className="w-5 h-5 rounded border border-white/[0.08] object-cover"
              onError={() => setSpellBroken(true)}
            />
          ) : null,
        )}
        {keystoneId !== undefined && data?.perkIcons[keystoneId] && !spellBroken && (
          <img
            src={data.perkIcons[keystoneId]}
            alt="Keystone"
            title="Keystone"
            loading="lazy"
            className="w-5 h-5 rounded border border-white/[0.08] object-cover"
            onError={() => setSpellBroken(true)}
          />
        )}
      </div>
    </div>
  );
}

export function LiveGamePanel({
  liveGame,
  lastStats,
  queueLabel,
  ddragonVersion,
}: {
  liveGame: LiveGame;
  lastStats?: Record<string, LastMatchStats> | null;
  queueLabel?: string | null;
  ddragonVersion?: string | null;
}) {
  const ownVersion = useDdragonVersion();
  const version = ddragonVersion ?? ownVersion ?? "";
  const data = useDdragonData(version || null);
  const elapsed = useElapsedSec(liveGame.gameStartTime);

  const queueType = QUEUE_ID_TO_TYPE[liveGame.gameQueueConfigId];
  const label = queueLabel ?? QUEUE_LABELS[liveGame.gameQueueConfigId] ?? `Queue ${liveGame.gameQueueConfigId}`;
  const blue = liveGame.participants.filter((p) => p.teamId === 100);
  const red = liveGame.participants.filter((p) => p.teamId === 200);
  const blueBans = liveGame.bannedChampions.filter((b) => b.teamId === 100);
  const redBans = liveGame.bannedChampions.filter((b) => b.teamId === 200);

  const participantPuuids = liveGame.participants.map((p) => p.puuid).filter(Boolean);
  const liveRanks = useLiveRanks("lol", liveGame.platformId, participantPuuids);

  const rankFor = (puuid: string): RankedStanding | undefined => {
    const list = liveRanks?.[puuid];
    if (!list || list.length === 0) return undefined;
    // Prefer the standing for the queue this live game is in; fall back to
    // the first entry when unknown.
    return list.find((s) => s.queueType === queueType) ?? list[0];
  };

  const spectateUrl =
    liveGame.observers.encryptionKey &&
    `riot://spectate?platform_id=${liveGame.platformId}&game_id=${liveGame.gameId}&encryption_key=${liveGame.observers.encryptionKey}`;

  const teamColumns = (team: typeof blue, bans: typeof blueBans, accent: string, vsLabel: string) => (
    <div className="flex-1 min-w-0 space-y-2">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[10px] font-mono uppercase tracking-wider" style={{ color: accent }}>
          {vsLabel}
        </span>
        <div className="flex items-center gap-0.5">
          {bans.map((b) => (
            <BanSquare key={b.pickTurn} championId={b.championId} version={version} data={data} />
          ))}
          {bans.length === 0 && <span className="text-[9px] text-fg-ghost">no bans</span>}
        </div>
      </div>
      <div className="space-y-1.5">
        {team.map((p) => (
          <ParticipantRow
            key={p.puuid || `${p.teamId}-${p.summonerName}`}
            p={p}
            knownRank={rankFor(p.puuid)}
            lastStats={lastStats?.[p.puuid]}
            version={version}
            data={data}
          />
        ))}
      </div>
    </div>
  );

  return (
    <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <span className="relative flex size-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500/60" />
          <span className="relative inline-flex size-2 rounded-full bg-red-500" />
        </span>
        <div className="flex items-baseline gap-2 min-w-0">
          <p className="eyebrow">Live Now</p>
          <p className="text-ui text-fg-subtle truncate">{label}</p>
        </div>
        <p className="ml-auto font-mono text-[13px] text-fg-label tabular-nums">
          {liveGame.gameStartTime ? fmtDuration(elapsed) : "--:--"}
        </p>
      </div>

      {/* Teams */}
      <div className="flex flex-col md:flex-row gap-5">
        {teamColumns(blue, blueBans, "#7ea6f2", "Blue")}
        <div className="hidden md:flex items-center justify-center px-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-fg-ghost">vs</span>
        </div>
        {teamColumns(red, redBans, "#f27e7e", "Red")}
      </div>

      {/* Spectate / replay honesty */}
      <div className="border-t border-line pt-3">
        <Tooltip>
          <TooltipTrigger render={<p className="text-label text-fg-muted cursor-default w-fit" />}>
            Riot doesn't expose replay downloads via its public API — you can still spectate this game from the League
            client with the fields below.
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            The spectator feed is live only; finished games are covered by this player's Match History, whose Matchup
            tab replays the full game data from match-v5.
          </TooltipContent>
        </Tooltip>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-fg-subtle">
          <span>platform: {liveGame.platformId}</span>
          <span>gameId: {liveGame.gameId}</span>
          {liveGame.observers.encryptionKey && <span>key: {liveGame.observers.encryptionKey.slice(0, 12)}…</span>}
          {spectateUrl && (
            <a href={spectateUrl} className={cn("text-primary underline underline-offset-2 transition-colors")}>
              Spectate in client
            </a>
          )}
        </div>
        <p className="mt-2 text-[10px] text-fg-ghost">
          Ranks are live (league-v4); KDA/CS/gold shown are from each tracked player's last ranked game — Riot's public
          API does not expose in-game stats.
        </p>
      </div>
    </div>
  );
}

// Row for a finished game: real KDA from match-v5 once the result lands,
// plain lobby info while Riot is still publishing it.
type FinishedRow = {
  puuid: string;
  championId: number;
  championName: string;
  gameName: string;
  tagLine: string;
  role: string;
  resultStats: { win: boolean; kills: number; deaths: number; assists: number } | null;
};

function FinishedParticipantRow({
  p,
  knownRank,
  version,
  data,
}: {
  p: FinishedRow;
  knownRank: RankedStanding | undefined;
  version: string;
  data: DdragonData | null;
}) {
  const championName = p.championName || data?.championNames[String(p.championId)] || "";
  const [champBroken, setChampBroken] = useState(false);

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <ChampionSquare
        championId={p.championId}
        name={championName}
        version={version}
        broken={champBroken}
        onError={() => setChampBroken(true)}
        size={34}
      />

      <div className="flex-1 min-w-0">
        <p className="text-[12px] truncate text-foreground">
          {p.gameName || "Unknown"}
          {p.tagLine && <span className="text-[rgba(210,213,216,0.3)]">#{p.tagLine}</span>}
        </p>
        <div className="flex items-center gap-1.5 min-w-0">
          <RoleLabel role={p.role} />
          {championName && <span className="text-[10px] truncate text-fg-subtle">{championName}</span>}
          <RankChip standing={knownRank} />
        </div>
      </div>

      <div className="shrink-0 font-mono text-[10px]">
        {p.resultStats ? (
          <div className="flex items-center gap-2">
            <span style={{ color: p.resultStats.win ? "#86efac" : "#fca5a5" }}>
              {p.resultStats.kills}
              <span className="text-fg-glyph">/</span>
              <span className="text-primary">{p.resultStats.deaths}</span>
              <span className="text-fg-glyph">/</span>
              {p.resultStats.assists}
            </span>
            <span className="uppercase tracking-wider" style={{ color: p.resultStats.win ? "#86efac" : "#fca5a5" }}>
              {p.resultStats.win ? "win" : "loss"}
            </span>
          </div>
        ) : (
          <span className="text-fg-ghost">···</span>
        )}
      </div>
    </div>
  );
}

// Shown when the live game just ended: the panel stays up with the final
// lobby and swaps in the real match-v5 result (win/KDA per participant) as
// soon as Riot publishes it — instead of vanishing and leaving the game's
// outcome only in Match History after the next account sync.
export function FinishedGamePanel({
  liveGame,
  result,
  queueLabel,
  resultUnavailable,
  ddragonVersion,
}: {
  liveGame: LiveGame;
  result: FinishedGameResult | null;
  queueLabel?: string | null;
  resultUnavailable?: boolean;
  ddragonVersion?: string | null;
}) {
  const ownVersion = useDdragonVersion();
  const version = ddragonVersion ?? ownVersion ?? "";
  const data = useDdragonData(version || null);

  const queueType = QUEUE_ID_TO_TYPE[liveGame.gameQueueConfigId];
  const label = queueLabel ?? QUEUE_LABELS[liveGame.gameQueueConfigId] ?? `Queue ${liveGame.gameQueueConfigId}`;

  const participantPuuids = liveGame.participants.map((p) => p.puuid).filter(Boolean);
  const liveRanks = useLiveRanks("lol", liveGame.platformId, participantPuuids);
  const rankFor = (puuid: string): RankedStanding | undefined => {
    const list = liveRanks?.[puuid];
    if (!list || list.length === 0) return undefined;
    return list.find((s) => s.queueType === queueType) ?? list[0];
  };

  const winnerTeamId = result?.participants.find((p) => p.win)?.teamId ?? null;

  const rowsFor = (teamId: number): FinishedRow[] =>
    liveGame.participants
      .filter((p) => p.teamId === teamId)
      .map((p) => {
        // Bots can lack a puuid, so a puuid match is the identity check and
        // unmatched participants simply stay in "waiting" mode.
        const rp = result?.participants.find((x) => x.puuid === p.puuid);
        return {
          puuid: p.puuid,
          championId: p.championId,
          championName: rp?.championName || p.championName,
          gameName: rp?.gameName || p.gameName || p.summonerName,
          tagLine: rp?.tagLine || p.tagLine,
          role: rp?.role || p.role,
          resultStats: rp ? { win: rp.win, kills: rp.kills, deaths: rp.deaths, assists: rp.assists } : null,
        };
      });

  const teamColumns = (teamId: 100 | 200, accent: string, teamLabel: string) => {
    const won = winnerTeamId === teamId;
    const lost = result !== null && winnerTeamId !== null && !won;
    return (
      <div className="flex-1 min-w-0 space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <span
            className="text-[10px] font-mono uppercase tracking-wider"
            style={{ color: won ? "#86efac" : lost ? "#fca5a5" : accent }}
          >
            {teamLabel}
            {won ? " · won" : lost ? " · lost" : ""}
          </span>
        </div>
        <div className="space-y-1.5">
          {rowsFor(teamId).map((p) => (
            <FinishedParticipantRow
              key={p.puuid || `${teamId}-${p.gameName}`}
              p={p}
              knownRank={rankFor(p.puuid)}
              version={version}
              data={data}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <p className="eyebrow">{result ? "Final Result" : "Game Ended"}</p>
          <p className="text-ui text-fg-subtle truncate">{label}</p>
        </div>
        <p className="ml-auto font-mono text-[13px] text-fg-label tabular-nums">
          {result ? fmtDuration(result.durationSec) : "--:--"}
        </p>
      </div>

      {/* Teams */}
      <div className="flex flex-col md:flex-row gap-5">
        {teamColumns(100, "#7ea6f2", "Blue")}
        <div className="hidden md:flex items-center justify-center px-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-fg-ghost">vs</span>
        </div>
        {teamColumns(200, "#f27e7e", "Red")}
      </div>

      <div className="border-t border-line pt-3">
        <p className="text-[10px] text-fg-ghost">
          {result
            ? "Real result from match-v5 — the full replay (items, runes, timeline) lands in this player's Match History after the next account sync."
            : resultUnavailable
              ? "Riot hasn't published this game yet — it will appear in Match History after the next account sync."
              : "Riot publishes match data a couple of minutes after the game ends — the real result appears here automatically."}
        </p>
      </div>
    </div>
  );
}

function BanSquare({
  championId,
  version,
  data,
}: {
  championId: number;
  version: string;
  data: DdragonData | null;
}) {
  const name = data?.championNames[String(championId)] ?? "";
  const [broken, setBroken] = useState(false);
  if (!name || broken) {
    return (
      <span
        className="w-5 h-5 rounded border border-white/[0.06] bg-white/[0.02] flex items-center justify-center text-[8px] text-fg-ghost"
        title={`Banned champion ${championId}`}
      >
        #{championId}
      </span>
    );
  }
  return (
    <img
      src={`https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${name}.png`}
      alt={`Banned ${name}`}
      title={`Banned ${name}`}
      loading="lazy"
      className="w-5 h-5 rounded border border-white/[0.06] object-cover opacity-60 grayscale"
      onError={() => setBroken(true)}
    />
  );
}
