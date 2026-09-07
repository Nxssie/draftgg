ALTER TABLE "personal_elo_history" DROP CONSTRAINT "personal_elo_history_puuid_match_id_pk";--> statement-breakpoint
ALTER TABLE "personal_elo_seasons" DROP CONSTRAINT "personal_elo_seasons_puuid_season_pk";--> statement-breakpoint
ALTER TABLE "personal_elo_history" ADD CONSTRAINT "personal_elo_history_puuid_ladder_match_id_pk" PRIMARY KEY("puuid","ladder","match_id");--> statement-breakpoint
ALTER TABLE "personal_elo_seasons" ADD CONSTRAINT "personal_elo_seasons_puuid_ladder_season_pk" PRIMARY KEY("puuid","ladder","season");