import { db, schema } from "@draftgg/db";
import { eq, and } from "drizzle-orm";
import { LolEsportsUnofficialProvider } from "@draftgg/game-lol";
import type { LolTournament, LolScheduleEvent, LolScheduleTeam } from "@draftgg/game-lol";
import type { QueuePort } from "@draftgg/core";

const LOL_LEAGUE_IDS_DEFAULT = [
  "98767991302996019", // LEC
  "98767991299243165", // LCS
  "98767991310872058", // LCK
  "98767991314006698", // LPL
  "98767991325878492", // MSI
  "98767975604431411", // Worlds
];

/**
 * syncCatalog — seed the DB with leagues/splits/matchdays/matches from lolesports.
 * Idempotent: all writes use onConflictDoUpdate/onConflictDoNothing.
 * Controlled by LOL_LEAGUE_IDS env var (comma-separated lolesports league IDs).
 */
export async function syncCatalog(queue: QueuePort): Promise<void> {
  const rawIds = process.env.LOL_LEAGUE_IDS;
  const leagueIds = rawIds
    ? rawIds.split(",").map((s) => s.trim()).filter(Boolean)
    : LOL_LEAGUE_IDS_DEFAULT;

  const provider = new LolEsportsUnofficialProvider();
  const currentYear = new Date().getFullYear();

  for (const esLeagueId of leagueIds) {
    try {
      console.log(`📅 catalog-sync: fetching schedule for league ${esLeagueId}...`);

      const [allTournaments, allEvents] = await Promise.all([
        provider.fetchTournaments(esLeagueId),
        provider.fetchScheduleForLeague(esLeagueId),
      ]);

      // Only sync current year and next year — historical splits not needed for gameplay
      const tournaments = allTournaments.filter((t) => {
        const year = new Date(t.startDate).getFullYear();
        return year >= currentYear && year <= currentYear + 1;
      });

      if (tournaments.length === 0) {
        console.log(`  ℹ️ No current/upcoming tournaments for league ${esLeagueId}`);
        continue;
      }

      console.log(`  Found ${tournaments.length} tournament(s), ${allEvents.length} total events`);

      for (const tournament of tournaments) {
        try {
          // Assign events to this tournament by date range
          const start = new Date(tournament.startDate).getTime();
          // endDate from API may not cover playoffs — add 7-day buffer
          const end = new Date(tournament.endDate).getTime() + 7 * 24 * 3600 * 1000;
          const events = allEvents.filter((ev) => {
            const t = new Date(ev.startTime).getTime();
            return t >= start && t <= end;
          });

          await syncTournament(tournament, events, queue);
          console.log(`  ✓ ${tournament.slug}: ${events.length} events synced`);
        } catch (err) {
          console.error(`❌ catalog-sync: failed tournament ${tournament.id}:`, err);
        }
      }
    } catch (err) {
      console.error(`❌ catalog-sync: failed league ${esLeagueId}:`, err);
    }
  }
}

async function syncTournament(
  tournament: LolTournament,
  events: LolScheduleEvent[],
  queue: QueuePort,
): Promise<void> {
  if (events.length === 0) return;

  // 1. Upsert esports league
  await db
    .insert(schema.leagues)
    .values({
      id: tournament.leagueId,
      gameId: "lol",
      slug: tournament.leagueSlug,
      name: tournament.leagueName,
      region: tournament.leagueRegion || "INTERNATIONAL",
      tier: 1,
    })
    .onConflictDoUpdate({
      target: schema.leagues.id,
      set: { name: tournament.leagueName, slug: tournament.leagueSlug },
    });

  // 2. Upsert split
  const year = new Date(tournament.startDate).getFullYear() || new Date().getFullYear();
  const season = deriveSeason(tournament.slug, tournament.startDate);
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const splitName = `${tournament.leagueName} ${cap(season)} ${year}`;

  await db
    .insert(schema.splits)
    .values({
      id: tournament.id,
      leagueId: tournament.leagueId,
      slug: tournament.slug,
      name: splitName,
      year,
      season,
    })
    .onConflictDoUpdate({
      target: schema.splits.id,
      set: { name: splitName },
    });

  // Resolve actual split ID (in case a split with same slug already existed with a different ID)
  const [split] = await db
    .select({ id: schema.splits.id })
    .from(schema.splits)
    .where(
      and(
        eq(schema.splits.leagueId, tournament.leagueId),
        eq(schema.splits.slug, tournament.slug),
      ),
    )
    .limit(1);

  const splitId = split?.id ?? tournament.id;

  // 3. Group events by blockName, sort blocks by earliest startTime
  const blockMap = new Map<string, LolScheduleEvent[]>();
  for (const ev of events) {
    const block = ev.blockName || "Week 1";
    const list = blockMap.get(block) ?? [];
    list.push(ev);
    blockMap.set(block, list);
  }

  const sortedBlocks = [...blockMap.entries()].sort(([, a], [, b]) => {
    const aMin = Math.min(...a.map((e) => new Date(e.startTime).getTime()));
    const bMin = Math.min(...b.map((e) => new Date(e.startTime).getTime()));
    return aMin - bMin;
  });

  // 4. Upsert matchdays and their matches
  for (let i = 0; i < sortedBlocks.length; i++) {
    const [, blockEvents] = sortedBlocks[i];
    const gameweekNumber = i + 1;
    const matchdayId = `${splitId}-gw${gameweekNumber}`;

    const times = blockEvents.map((e) => new Date(e.startTime).getTime()).filter((t) => !isNaN(t));
    if (times.length === 0) continue;

    const lockAt = Math.floor(Math.min(...times) / 1000);
    const endsAt = Math.floor(Math.max(...times) / 1000) + 3 * 3600;

    await db
      .insert(schema.matchdays)
      .values({
        id: matchdayId,
        splitId,
        gameweekNumber,
        lockAt,
        startsAt: lockAt,
        endsAt,
        status: "draft",
      })
      .onConflictDoUpdate({
        target: schema.matchdays.id,
        set: { lockAt, startsAt: lockAt, endsAt, gameweekNumber },
      });

    for (const ev of blockEvents) {
      await syncMatch(ev, matchdayId, tournament.leagueId, queue);
    }
  }
}

async function syncMatch(
  ev: LolScheduleEvent,
  matchdayId: string,
  leagueId: string,
  queue: QueuePort,
): Promise<void> {
  if (ev.teams.length < 2) return;

  const startMs = new Date(ev.startTime).getTime();
  if (isNaN(startMs)) return;

  const [team1Id, team2Id] = await Promise.all([
    resolveTeam(ev.teams[0]),
    resolveTeam(ev.teams[1]),
  ]);
  if (!team1Id || !team2Id) return;

  const startedAt = Math.floor(startMs / 1000);
  const status = mapState(ev.state);
  const winnerTeam =
    ev.state === "completed"
      ? ev.teams.find((t) => t.result?.outcome === "win")
      : undefined;
  const winnerId = winnerTeam ? await resolveTeam(winnerTeam) : null;

  const matchId = `lol-match-${ev.matchId}`;

  await db
    .insert(schema.matches)
    .values({
      id: matchId,
      matchdayId,
      leagueId,
      bestOf: ev.bestOf,
      status,
      team1Id,
      team2Id,
      winnerId: winnerId ?? null,
      startedAt,
    })
    .onConflictDoUpdate({
      target: schema.matches.id,
      set: { status, winnerId: winnerId ?? null, startedAt, bestOf: ev.bestOf },
    });

  await db
    .insert(schema.externalIds)
    .values({
      entityType: "match",
      internalId: matchId,
      source: "lolesports",
      externalId: ev.matchId,
      confidence: "exact",
      metadata: ev.gameIds.length > 0 ? { gameIds: ev.gameIds } : {},
    })
    .onConflictDoUpdate({
      target: [
        schema.externalIds.entityType,
        schema.externalIds.internalId,
        schema.externalIds.source,
      ],
      set: {
        externalId: ev.matchId,
        metadata: ev.gameIds.length > 0 ? { gameIds: ev.gameIds } : {},
      },
    });

  if (status === "final") {
    const [hasStats] = await db
      .select({ playerId: schema.playerMatchStats.playerId })
      .from(schema.playerMatchStats)
      .where(eq(schema.playerMatchStats.matchId, matchId))
      .limit(1);

    if (!hasStats) {
      // A previous attempt may have permanently failed (e.g. provider circuit
      // breaker) and still be lingering in Redis under this same fixed id —
      // clear it first so this retry isn't silently deduplicated away.
      await queue.removeJob("stats-fetch", `stats-final-${matchId}`);
      await queue.add("stats-fetch", {
        type: "stats.fetch.final",
        id: `stats-final-${matchId}`,
        payload: { matchId, matchdayId, isFinal: true },
      });
    }
  }
}

async function resolveTeam(team: LolScheduleTeam): Promise<string | null> {
  const rawSlug = team.slug || team.code;
  if (!rawSlug) return null;
  const slug = rawSlug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) return null;

  // Try to insert; onConflictDoNothing handles both PK and (gameId, slug) conflicts
  await db
    .insert(schema.teams)
    .values({
      id: `lol-${slug}`,
      gameId: "lol",
      slug,
      name: team.name,
      acronym: team.code,
      region: "UNKNOWN",
      imageUrls: team.image ? { default: team.image } : {},
    })
    .onConflictDoNothing();

  // Look up actual ID (handles pre-existing teams created by roster-sync with different IDs)
  const [row] = await db
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(and(eq(schema.teams.gameId, "lol"), eq(schema.teams.slug, slug)))
    .limit(1);

  return row?.id ?? null;
}

function mapState(state: string): string {
  switch (state) {
    case "completed":
      return "final";
    case "inProgress":
      return "live";
    default:
      return "upcoming";
  }
}

function deriveSeason(
  slug: string,
  startDate: string,
): "spring" | "summer" | "winter" {
  const lower = slug.toLowerCase();
  if (
    lower.includes("spring") ||
    lower.includes("split-1") ||
    lower.includes("split_1") ||
    lower.includes("opening")
  )
    return "spring";
  if (
    lower.includes("summer") ||
    lower.includes("split-2") ||
    lower.includes("split_2") ||
    lower.includes("closing")
  )
    return "summer";
  if (
    lower.includes("winter") ||
    lower.includes("split-3") ||
    lower.includes("split_3")
  )
    return "winter";

  const month = new Date(startDate).getMonth() + 1;
  if (month >= 1 && month <= 5) return "spring";
  if (month >= 6 && month <= 9) return "summer";
  return "winter";
}
