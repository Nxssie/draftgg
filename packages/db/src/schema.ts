import {
  pgTable,
  text,
  integer,
  real,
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
    discordId: text("discord_id").notNull().unique(),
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
