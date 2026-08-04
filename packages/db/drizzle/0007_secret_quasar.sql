CREATE TABLE "ranked_lp_history" (
	"puuid" text NOT NULL,
	"queue_type" text NOT NULL,
	"game_id" text NOT NULL,
	"tier" text NOT NULL,
	"rank" text DEFAULT '' NOT NULL,
	"league_points" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"snapshot_at" integer NOT NULL,
	CONSTRAINT "ranked_lp_history_puuid_queue_type_snapshot_at_pk" PRIMARY KEY("puuid","queue_type","snapshot_at")
);
--> statement-breakpoint
ALTER TABLE "ranked_lp_history" ADD CONSTRAINT "ranked_lp_history_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rlh_puuid_queue_idx" ON "ranked_lp_history" USING btree ("puuid","queue_type","snapshot_at");