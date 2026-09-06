CREATE TABLE "personal_elo_history" (
	"puuid" text NOT NULL,
	"match_id" text NOT NULL,
	"game_id" text NOT NULL,
	"elo_version" integer DEFAULT 1 NOT NULL,
	"rating_before" real NOT NULL,
	"rating_after" real NOT NULL,
	"delta" real NOT NULL,
	"k_factor" real NOT NULL,
	"win" boolean NOT NULL,
	"games_played" integer NOT NULL,
	"played_at" integer NOT NULL,
	CONSTRAINT "personal_elo_history_puuid_match_id_pk" PRIMARY KEY("puuid","match_id")
);
--> statement-breakpoint
ALTER TABLE "personal_matches" ADD COLUMN "remade" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_elo_history" ADD CONSTRAINT "personal_elo_history_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_elo_history_played_idx" ON "personal_elo_history" USING btree ("puuid","played_at");