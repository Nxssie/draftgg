import {
  pgTable,
  text,
  integer,
  real,
  doublePrecision,
  boolean,
  jsonb,
  timestamp,
  unique,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

// ── Catalog ──────────────────────────────────────────────
export const games = pgTable("games", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  pluginPackage: text("plugin_package").notNull(),
  createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
});

export const leagues = pgTable(
  "leagues",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    region: text("region").notNull(),
    tier: integer("tier").notNull().default(1),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [unique().on(t.gameId, t.slug)],
);

export const splits = pgTable(
  "splits",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leagues.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    year: integer("year").notNull(),
    season: text("season").notNull(), // spring | summer | winter
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [unique().on(t.leagueId, t.slug)],
);

export const matchdays = pgTable(
  "matchdays",
  {
    id: text("id").primaryKey(),
    splitId: text("split_id")
      .notNull()
      .references(() => splits.id),
    gameweekNumber: integer("gameweek_number").notNull(),
    lockAt: integer("lock_at").notNull(),
    status: text("status").notNull().default("draft"),
    startsAt: integer("starts_at"),
    endsAt: integer("ends_at"),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("matchdays_split_idx").on(t.splitId)],
);

export const teams = pgTable(
  "teams",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    acronym: text("acronym").notNull(),
    region: text("region").notNull(),
    imageUrls: jsonb("image_urls").$type<Record<string, string>>().default({}),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [unique().on(t.gameId, t.slug)],
);

export const players = pgTable(
  "players",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    handle: text("handle").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    position: text("position").notNull(),
    currentTeamId: text("current_team_id").references(() => teams.id),
    imageUrl: text("image_url"),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("players_game_idx").on(t.gameId), index("players_team_idx").on(t.currentTeamId)],
);

export const matches = pgTable(
  "matches",
  {
    id: text("id").primaryKey(),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    leagueId: text("league_id")
      .notNull()
      .references(() => leagues.id),
    bestOf: integer("best_of").notNull().default(1),
    status: text("status").notNull().default("upcoming"),
    team1Id: text("team1_id")
      .notNull()
      .references(() => teams.id),
    team2Id: text("team2_id")
      .notNull()
      .references(() => teams.id),
    winnerId: text("winner_id").references(() => teams.id),
    startedAt: integer("started_at"),
    endedAt: integer("ended_at"),
    payloadHash: text("payload_hash"),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    index("matches_matchday_idx").on(t.matchdayId),
    index("matches_status_idx").on(t.status),
  ],
);

// ── Stats ────────────────────────────────────────────────
export const playerMatchStats = pgTable(
  "player_match_stats",
  {
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id),
    stats: jsonb("stats").$type<Record<string, unknown>>().notNull(),
    revision: integer("revision").notNull().default(1),
    sourceProvider: text("source_provider").notNull(),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.playerId] }),
    index("pms_player_idx").on(t.playerId),
  ],
);

// ── Scoring ──────────────────────────────────────────────
export const scoringRuleSets = pgTable(
  "scoring_rule_sets",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    scope: text("scope").notNull().default("global"), // global | competition
    competitionId: text("competition_id"),
    version: integer("version").notNull().default(1),
    rules: jsonb("rules").$type<Array<{ stat: string; pointsPerUnit: number; cap?: number }>>().notNull(),
    captainMultiplier: real("captain_multiplier").notNull().default(1.5),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("scoring_game_idx").on(t.gameId)],
);

export const playerGameweekScores = pgTable(
  "player_gameweek_scores",
  {
    playerId: text("player_id")
      .notNull()
      .references(() => players.id),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    points: real("points").notNull().default(0),
    breakdown: jsonb("breakdown").$type<Record<string, number>>().notNull(),
    ruleSetVersion: integer("rule_set_version").notNull(),
    revision: integer("revision").notNull().default(1),
    computedAt: integer("computed_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.matchdayId] }),
    index("pgws_matchday_idx").on(t.matchdayId),
  ],
);

export const playerPrices = pgTable(
  "player_prices",
  {
    playerId: text("player_id")
      .notNull()
      .references(() => players.id),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    price: real("price").notNull(),
    previousPrice: real("previous_price"),
    computedAt: integer("computed_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.playerId, t.matchdayId] }),
    index("pp_matchday_idx").on(t.matchdayId),
  ],
);

export const scoreAuditLogs = pgTable(
  "score_audit_logs",
  {
    id: text("id").primaryKey(),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    oldPoints: real("old_points"),
    newPoints: real("new_points").notNull(),
    reason: text("reason").notNull(),
    ruleSetVersion: integer("rule_set_version").notNull(),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("sal_matchday_idx").on(t.matchdayId)],
);

// ── Identity ─────────────────────────────────────────────
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    // Null for tracked users not yet bound to a Discord login (see
    // import-ranked-player). The unique index ignores NULLs, so any number
    // of unbound users can coexist.
    discordId: text("discord_id").unique(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    role: text("role").notNull().default("user"),
    tokenVersion: integer("token_version").notNull().default(0),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("users_discord_idx").on(t.discordId)],
);

// ── Fantasy / Competitions ───────────────────────────────
export const fantasyLeagues = pgTable(
  "fantasy_leagues",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    type: text("type").notNull().default("private"), // global | private
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    // The competitive league (LEC, LCS...) this fantasy league drafts from —
    // scopes which matchdays/gameweeks and players show up in the draft UI.
    leagueId: text("league_id")
      .notNull()
      .references(() => leagues.id),
    joinCode: text("join_code").unique(),
    scoringRuleSetId: text("scoring_rule_set_id").references(() => scoringRuleSets.id),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("fl_game_idx").on(t.gameId), index("fl_league_idx").on(t.leagueId)],
);

export const leagueMemberships = pgTable(
  "league_memberships",
  {
    leagueId: text("league_id")
      .notNull()
      .references(() => fantasyLeagues.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull().default("member"),
    joinedAt: integer("joined_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.userId] })],
);

export const lineups = pgTable(
  "lineups",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    leagueId: text("league_id")
      .notNull()
      .references(() => fantasyLeagues.id, { onDelete: "cascade" }),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    status: text("status").notNull().default("draft"),
    totalSpend: real("total_spend").notNull().default(0),
    lockedAt: integer("locked_at"),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    unique("lineups_user_league_matchday_uq").on(t.userId, t.leagueId, t.matchdayId),
    index("lineups_matchday_idx").on(t.matchdayId),
  ],
);

export const lineupSlots = pgTable(
  "lineup_slots",
  {
    lineupId: text("lineup_id")
      .notNull()
      .references(() => lineups.id, { onDelete: "cascade" }),
    slotId: text("slot_id").notNull(),
    playerId: text("player_id")
      .notNull()
      .references(() => players.id),
    priceAtLock: real("price_at_lock").notNull(),
    isCaptain: boolean("is_captain").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.lineupId, t.slotId] })],
);

export const lineupGameweekScores = pgTable(
  "lineup_gameweek_scores",
  {
    lineupId: text("lineup_id")
      .notNull()
      .references(() => lineups.id, { onDelete: "cascade" }),
    matchdayId: text("matchday_id")
      .notNull()
      .references(() => matchdays.id),
    totalPoints: real("total_points").notNull().default(0),
    computedAt: integer("computed_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.lineupId, t.matchdayId] })],
);

export const leaderboardEntries = pgTable(
  "leaderboard_entries",
  {
    leagueId: text("league_id")
      .notNull()
      .references(() => fantasyLeagues.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    // Empty string '' = cumulative/overall row; a matchday id = per-gameweek row.
    // PK columns cannot be NULL in Postgres, so we use a sentinel instead.
    matchdayId: text("matchday_id").notNull().default(""),
    totalPoints: real("total_points").notNull().default(0),
    rank: integer("rank").notNull(),
    updatedAt: integer("updated_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.userId, t.matchdayId] }),
    index("lb_league_matchday_idx").on(t.leagueId, t.matchdayId),
  ],
);

// ── Personal play (solo queue tracking) ─────────────────
// A user's own ranked/normal matches, separate domain from the pro catalog.
// puuid is the per-game account identity; no FK to the catalog players table.
export const linkedGameAccounts = pgTable(
  "linked_game_accounts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    platform: text("platform").notNull(), // platform routing, e.g. "euw1"
    region: text("region").notNull(), // regional routing, e.g. "europe"
    gameName: text("game_name").notNull(),
    tagLine: text("tag_line").notNull(),
    puuid: text("puuid").notNull(),
    lastSyncAt: integer("last_sync_at"), // null = never synced (initial backfill pending)
    // Summoner icon (summoner-v4), refreshed on every sync. Deliberately
    // separate from users.avatarUrl (the Discord avatar) — public ranked
    // pages show this, never the linked user's Discord identity.
    profileIconId: integer("profile_icon_id"),
    linkedAt: integer("linked_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.gameId, t.platform] }),
    unique("linked_game_accounts_puuid_uq").on(t.puuid),
  ],
);

export const personalMatches = pgTable(
  "personal_matches",
  {
    puuid: text("puuid").notNull(),
    matchId: text("match_id").notNull(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    playedAt: integer("played_at").notNull(),
    durationSec: integer("duration_sec").notNull(),
    patch: text("patch").notNull().default(""),
    queueId: integer("queue_id").notNull().default(0),
    championId: integer("champion_id").notNull().default(0),
    championName: text("champion_name").notNull().default(""),
    role: text("role").notNull().default(""),
    win: boolean("win").notNull().default(false),
    remade: boolean("remade").notNull().default(false),
    kills: integer("kills").notNull().default(0),
    deaths: integer("deaths").notNull().default(0),
    assists: integer("assists").notNull().default(0),
    items: jsonb("items").$type<number[]>().notNull().default([]),
    // The whole lobby (allies and enemies), for cross-account ELO: tracked
    // opponents' ratings feed the expected score. Empty for matches synced
    // before v3 — backfilled from Riot on the next account sync.
    participants: jsonb("participants").$type<{ puuid: string; teamId: number }[]>().notNull().default([]),
    perks: jsonb("perks").$type<Record<string, unknown>>().notNull().default({}),
    itemEvents: jsonb("item_events").$type<{ t: number; itemId: number }[]>().notNull().default([]),
    stats: jsonb("stats").$type<Record<string, unknown>>().notNull(),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.puuid, t.matchId] }),
    index("personal_matches_played_idx").on(t.puuid, t.playedAt),
  ],
);

// A user's ranked ladder standing per queue (league-v4 snapshot). Feeds the
// public ranked leaderboard; refreshed on every personal account sync.
export const rankedStandings = pgTable(
  "ranked_standings",
  {
    puuid: text("puuid").notNull(),
    queueType: text("queue_type").notNull(), // e.g. "RANKED_SOLO_5x5"
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    tier: text("tier").notNull(), // e.g. "GOLD"
    rank: text("rank").notNull().default(""), // division "IV".."I"; apex tiers report "I"
    leaguePoints: integer("league_points").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    updatedAt: integer("updated_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.puuid, t.queueType] }),
    index("ranked_standings_leaderboard_idx").on(t.gameId, t.queueType),
  ],
);

// LP history per ranked queue: appended whenever a sync observes a change in
// the ladder standing (tier/division/LP), so the evolution chart steps at
// real movement instead of one row per 15-min no-op sync.
export const rankedLpHistory = pgTable(
  "ranked_lp_history",
  {
    puuid: text("puuid").notNull(),
    queueType: text("queue_type").notNull(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    tier: text("tier").notNull(),
    rank: text("rank").notNull().default(""),
    leaguePoints: integer("league_points").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    snapshotAt: integer("snapshot_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.puuid, t.queueType, t.snapshotAt] }),
    index("rlh_puuid_queue_idx").on(t.puuid, t.queueType, t.snapshotAt),
  ],
);

// One row per ladder-eligible normal game (SR normals, versioned by
// eloVersion): the personal ELO ladder, two-layer like real ranked — the
// visible rating plus the hidden MMR it chases. Rows are season-scoped
// (season = UTC year); there is deliberately no "current" table — the current
// rating is the latest row (max season, then gamesPlayed), and the worker
// recomputes the whole ladder from zero on every account sync.
export const personalEloHistory = pgTable(
  "personal_elo_history",
  {
    puuid: text("puuid").notNull(),
    // Which personal ladder the row belongs to ("normal" = SR normals, "solo" =
    // ranked solo/duo). Queue sets are disjoint per ladder, so a matchId still
    // maps to one row per puuid; the column is in the PK for the per-ladder fold.
    ladder: text("ladder").notNull().default("normal"),
    matchId: text("match_id").notNull(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    eloVersion: integer("elo_version").notNull().default(2),
    season: text("season").notNull().default(""), // e.g. "2026"; pre-v2 rows are rewritten by recompute
    ratingBefore: doublePrecision("rating_before").notNull(),
    ratingAfter: doublePrecision("rating_after").notNull(),
    delta: doublePrecision("delta").notNull(),
    kFactor: doublePrecision("k_factor").notNull(),
    mmrBefore: doublePrecision("mmr_before").notNull().default(0),
    mmrAfter: doublePrecision("mmr_after").notNull().default(0),
    win: boolean("win").notNull(),
    gamesPlayed: integer("games_played").notNull(), // ladder game number after this match (1-based, per season)
    playedAt: integer("played_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.puuid, t.ladder, t.matchId] }),
    index("personal_elo_history_played_idx").on(t.puuid, t.playedAt),
    // The match-history join looks rows up by (puuid, matchId) without a ladder.
    index("personal_elo_history_match_idx").on(t.puuid, t.matchId),
  ],
);

// Season archive: one summary row per (puuid, ladder, season) with games — the
// end-of-season record that survives resets. The worker upserts it on every
// recompute; a season with no games has no row.
export const personalEloSeasons = pgTable(
  "personal_elo_seasons",
  {
    puuid: text("puuid").notNull(),
    ladder: text("ladder").notNull().default("normal"),
    season: text("season").notNull(), // e.g. "2026"
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    eloVersion: integer("elo_version").notNull().default(2),
    startRating: doublePrecision("start_rating").notNull(), // soft-reset value the season started from
    finalRating: doublePrecision("final_rating").notNull(),
    finalMmr: doublePrecision("final_mmr").notNull(),
    peak: doublePrecision("peak").notNull(), // highest visible rating in the season
    games: integer("games").notNull(),
    wins: integer("wins").notNull(),
    firstGameAt: integer("first_game_at").notNull(),
    lastGameAt: integer("last_game_at").notNull(),
    updatedAt: integer("updated_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [primaryKey({ columns: [t.puuid, t.ladder, t.season] })],
);

// ── External IDs ─────────────────────────────────────────
export const externalIds = pgTable(
  "external_ids",
  {
    entityType: text("entity_type").notNull(),
    internalId: text("internal_id").notNull(),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    confidence: text("confidence").notNull().default("exact"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [
    primaryKey({ columns: [t.entityType, t.internalId, t.source] }),
    index("eid_external_idx").on(t.entityType, t.externalId, t.source),
  ],
);
