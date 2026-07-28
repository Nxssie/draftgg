ALTER TABLE "leaderboard_entries" DROP CONSTRAINT "leaderboard_entries_league_id_fantasy_leagues_id_fk";
--> statement-breakpoint
ALTER TABLE "league_memberships" DROP CONSTRAINT "league_memberships_league_id_fantasy_leagues_id_fk";
--> statement-breakpoint
ALTER TABLE "lineup_gameweek_scores" DROP CONSTRAINT "lineup_gameweek_scores_lineup_id_lineups_id_fk";
--> statement-breakpoint
ALTER TABLE "lineup_slots" DROP CONSTRAINT "lineup_slots_lineup_id_lineups_id_fk";
--> statement-breakpoint
ALTER TABLE "lineups" DROP CONSTRAINT "lineups_league_id_fantasy_leagues_id_fk";
--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_memberships" ADD CONSTRAINT "league_memberships_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_gameweek_scores" ADD CONSTRAINT "lineup_gameweek_scores_lineup_id_lineups_id_fk" FOREIGN KEY ("lineup_id") REFERENCES "public"."lineups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineup_slots" ADD CONSTRAINT "lineup_slots_lineup_id_lineups_id_fk" FOREIGN KEY ("lineup_id") REFERENCES "public"."lineups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lineups" ADD CONSTRAINT "lineups_league_id_fantasy_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."fantasy_leagues"("id") ON DELETE cascade ON UPDATE no action;