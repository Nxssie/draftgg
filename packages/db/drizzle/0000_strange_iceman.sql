CREATE TABLE "external_ids" (
	"entity_type" text NOT NULL,
	"internal_id" text NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"confidence" text DEFAULT 'exact' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" integer NOT NULL,
	CONSTRAINT "external_ids_entity_type_internal_id_source_pk" PRIMARY KEY("entity_type","internal_id","source")
);
--> statement-breakpoint
CREATE TABLE "fantasy_leagues" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'private' NOT NULL,
	"game_id" text NOT NULL,
	"join_code" text,
	"scoring_rule_set_id" text,
	"created_by" text NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "fantasy_leagues_join_code_unique" UNIQUE("join_code")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"plugin_package" text NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "games_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "leaderboard_entries" (
	"league_id" text NOT NULL,
	"user_id" text NOT NULL,
	"matchday_id" text,
	"total_points" real DEFAULT 0 NOT NULL,
	"rank" integer NOT NULL,
	"updated_at" integer NOT NULL,
	CONSTRAINT "leaderboard_entries_league_id_user_id_matchday_id_pk" PRIMARY KEY("league_id","user_id","matchday_id")
);
--> statement-breakpoint
CREATE TABLE "league_memberships" (
	"league_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"joined_at" integer NOT NULL,
	CONSTRAINT "league_memberships_league_id_user_id_pk" PRIMARY KEY("league_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "leagues" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"region" text NOT NULL,
	"tier" integer DEFAULT 1 NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "leagues_game_id_slug_unique" UNIQUE("game_id","slug")
);
--> statement-breakpoint
CREATE TABLE "lineup_gameweek_scores" (
	"lineup_id" text NOT NULL,
	"matchday_id" text NOT NULL,
	"total_points" real DEFAULT 0 NOT NULL,
	"computed_at" integer NOT NULL,
	CONSTRAINT "lineup_gameweek_scores_lineup_id_matchday_id_pk" PRIMARY KEY("lineup_id","matchday_id")
);
--> statement-breakpoint
CREATE TABLE "lineup_slots" (
	"lineup_id" text NOT NULL,
	"slot_id" text NOT NULL,
	"player_id" text NOT NULL,
	"price_at_lock" real NOT NULL,
	"is_captain" boolean DEFAULT false NOT NULL,
	CONSTRAINT "lineup_slots_lineup_id_slot_id_pk" PRIMARY KEY("lineup_id","slot_id")
);
--> statement-breakpoint
CREATE TABLE "lineups" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"league_id" text NOT NULL,
	"matchday_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_spend" real DEFAULT 0 NOT NULL,
	"locked_at" integer,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matchdays" (
	"id" text PRIMARY KEY NOT NULL,
	"split_id" text NOT NULL,
	"gameweek_number" integer NOT NULL,
	"lock_at" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"starts_at" integer,
	"ends_at" integer,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"matchday_id" text NOT NULL,
	"league_id" text NOT NULL,
	"best_of" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'upcoming' NOT NULL,
	"team1_id" text NOT NULL,
	"team2_id" text NOT NULL,
	"winner_id" text,
	"started_at" integer,
	"ended_at" integer,
	"payload_hash" text,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_gameweek_scores" (
	"player_id" text NOT NULL,
	"matchday_id" text NOT NULL,
	"points" real DEFAULT 0 NOT NULL,
	"breakdown" jsonb NOT NULL,
	"rule_set_version" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"computed_at" integer NOT NULL,
	CONSTRAINT "player_gameweek_scores_player_id_matchday_id_pk" PRIMARY KEY("player_id","matchday_id")
);
--> statement-breakpoint
CREATE TABLE "player_match_stats" (
	"match_id" text NOT NULL,
	"player_id" text NOT NULL,
	"stats" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"source_provider" text NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "player_match_stats_match_id_player_id_pk" PRIMARY KEY("match_id","player_id")
);
--> statement-breakpoint
CREATE TABLE "player_prices" (
	"player_id" text NOT NULL,
	"matchday_id" text NOT NULL,
	"price" real NOT NULL,
	"previous_price" real,
	"computed_at" integer NOT NULL,
	CONSTRAINT "player_prices_player_id_matchday_id_pk" PRIMARY KEY("player_id","matchday_id")
);
--> statement-breakpoint
CREATE TABLE "players" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"handle" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"position" text NOT NULL,
	"current_team_id" text,
	"image_url" text,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"player_id" text NOT NULL,
	"matchday_id" text NOT NULL,
	"old_points" real,
	"new_points" real NOT NULL,
	"reason" text NOT NULL,
	"rule_set_version" integer NOT NULL,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scoring_rule_sets" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"scope" text DEFAULT 'global' NOT NULL,
	"competition_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"rules" jsonb NOT NULL,
	"captain_multiplier" real DEFAULT 1.5 NOT NULL,
	"created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "splits" (
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"year" integer NOT NULL,
	"season" text NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "splits_league_id_slug_unique" UNIQUE("league_id","slug")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"acronym" text NOT NULL,
	"region" text NOT NULL,
	"image_urls" jsonb DEFAULT '{}'::jsonb,
	"created_at" integer NOT NULL,
	CONSTRAINT "teams_game_id_slug_unique" UNIQUE("game_id","slug")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"discord_id" text NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"role" text DEFAULT 'user' NOT NULL,
	"token_version" integer DEFAULT 0 NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "users_discord_id_unique" UNIQUE("discord_id")
);
--> statement-breakpoint
ALTER TABLE "fantasy_leagues" ADD CONSTRAINT "fantasy_leagues_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fantasy_leagues" ADD CONSTRAINT "fantasy_leagues_scoring_rule_set_id_scoring_rule_sets_id_fk" FOREIGN KEY ("scoring_rule_set_id") REFERENCES "public"."scoring_rule_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fantasy_leagues" ADD CONSTRAINT "fantasy_leagues_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_memberships" ADD CONSTRAINT "league_memberships_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_memberships" ADD CONSTRAINT "league_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_gameweek_scores" ADD CONSTRAINT "lineup_gameweek_scores_lineup_id_lineups_id_fk" FOREIGN KEY ("lineup_id") REFERENCES "public"."lineups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_gameweek_scores" ADD CONSTRAINT "lineup_gameweek_scores_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_slots" ADD CONSTRAINT "lineup_slots_lineup_id_lineups_id_fk" FOREIGN KEY ("lineup_id") REFERENCES "public"."lineups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_slots" ADD CONSTRAINT "lineup_slots_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchdays" ADD CONSTRAINT "matchdays_split_id_splits_id_fk" FOREIGN KEY ("split_id") REFERENCES "public"."splits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_team1_id_teams_id_fk" FOREIGN KEY ("team1_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_team2_id_teams_id_fk" FOREIGN KEY ("team2_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_winner_id_teams_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_gameweek_scores" ADD CONSTRAINT "player_gameweek_scores_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_gameweek_scores" ADD CONSTRAINT "player_gameweek_scores_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_match_stats" ADD CONSTRAINT "player_match_stats_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_match_stats" ADD CONSTRAINT "player_match_stats_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_prices" ADD CONSTRAINT "player_prices_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_prices" ADD CONSTRAINT "player_prices_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_current_team_id_teams_id_fk" FOREIGN KEY ("current_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_audit_logs" ADD CONSTRAINT "score_audit_logs_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_audit_logs" ADD CONSTRAINT "score_audit_logs_matchday_id_matchdays_id_fk" FOREIGN KEY ("matchday_id") REFERENCES "public"."matchdays"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scoring_rule_sets" ADD CONSTRAINT "scoring_rule_sets_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "splits" ADD CONSTRAINT "splits_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "eid_external_idx" ON "external_ids" USING btree ("entity_type","external_id","source");--> statement-breakpoint
CREATE INDEX "fl_game_idx" ON "fantasy_leagues" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "lb_league_matchday_idx" ON "leaderboard_entries" USING btree ("league_id","matchday_id");--> statement-breakpoint
CREATE INDEX "lineups_user_league_idx" ON "lineups" USING btree ("user_id","league_id");--> statement-breakpoint
CREATE INDEX "lineups_matchday_idx" ON "lineups" USING btree ("matchday_id");--> statement-breakpoint
CREATE INDEX "matchdays_split_idx" ON "matchdays" USING btree ("split_id");--> statement-breakpoint
CREATE INDEX "matches_matchday_idx" ON "matches" USING btree ("matchday_id");--> statement-breakpoint
CREATE INDEX "matches_status_idx" ON "matches" USING btree ("status");--> statement-breakpoint
CREATE INDEX "pgws_matchday_idx" ON "player_gameweek_scores" USING btree ("matchday_id");--> statement-breakpoint
CREATE INDEX "pms_player_idx" ON "player_match_stats" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "pp_matchday_idx" ON "player_prices" USING btree ("matchday_id");--> statement-breakpoint
CREATE INDEX "players_game_idx" ON "players" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "players_team_idx" ON "players" USING btree ("current_team_id");--> statement-breakpoint
CREATE INDEX "sal_matchday_idx" ON "score_audit_logs" USING btree ("matchday_id");--> statement-breakpoint
CREATE INDEX "scoring_game_idx" ON "scoring_rule_sets" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "users_discord_idx" ON "users" USING btree ("discord_id");