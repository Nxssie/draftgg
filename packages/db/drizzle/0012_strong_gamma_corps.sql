CREATE TABLE "personal_elo_seasons" (
	"puuid" text NOT NULL,
	"season" text NOT NULL,
	"game_id" text NOT NULL,
	"elo_version" integer DEFAULT 2 NOT NULL,
	"start_rating" double precision NOT NULL,
	"final_rating" double precision NOT NULL,
	"final_mmr" double precision NOT NULL,
	"peak" double precision NOT NULL,
	"games" integer NOT NULL,
	"wins" integer NOT NULL,
	"first_game_at" integer NOT NULL,
	"last_game_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	CONSTRAINT "personal_elo_seasons_puuid_season_pk" PRIMARY KEY("puuid","season")
);
--> statement-breakpoint
ALTER TABLE "personal_elo_history" ALTER COLUMN "elo_version" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "personal_elo_history" ADD COLUMN "season" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_elo_history" ADD COLUMN "mmr_before" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_elo_history" ADD COLUMN "mmr_after" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_elo_seasons" ADD CONSTRAINT "personal_elo_seasons_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;