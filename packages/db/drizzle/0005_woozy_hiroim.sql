CREATE TABLE "ranked_standings" (
	"puuid" text NOT NULL,
	"queue_type" text NOT NULL,
	"game_id" text NOT NULL,
	"tier" text NOT NULL,
	"rank" text DEFAULT '' NOT NULL,
	"league_points" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"updated_at" integer NOT NULL,
	CONSTRAINT "ranked_standings_puuid_queue_type_pk" PRIMARY KEY("puuid","queue_type")
);
--> statement-breakpoint
ALTER TABLE "ranked_standings" ADD CONSTRAINT "ranked_standings_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ranked_standings_leaderboard_idx" ON "ranked_standings" USING btree ("game_id","queue_type");