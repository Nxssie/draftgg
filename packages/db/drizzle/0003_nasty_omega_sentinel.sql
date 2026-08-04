CREATE TABLE "linked_game_accounts" (
	"user_id" text NOT NULL,
	"game_id" text NOT NULL,
	"platform" text NOT NULL,
	"region" text NOT NULL,
	"game_name" text NOT NULL,
	"tag_line" text NOT NULL,
	"puuid" text NOT NULL,
	"last_sync_at" integer,
	"linked_at" integer NOT NULL,
	CONSTRAINT "linked_game_accounts_user_id_game_id_platform_pk" PRIMARY KEY("user_id","game_id","platform"),
	CONSTRAINT "linked_game_accounts_puuid_uq" UNIQUE("puuid")
);
--> statement-breakpoint
CREATE TABLE "personal_matches" (
	"puuid" text NOT NULL,
	"match_id" text NOT NULL,
	"game_id" text NOT NULL,
	"played_at" integer NOT NULL,
	"duration_sec" integer NOT NULL,
	"patch" text DEFAULT '' NOT NULL,
	"queue_id" integer DEFAULT 0 NOT NULL,
	"champion_id" integer DEFAULT 0 NOT NULL,
	"champion_name" text DEFAULT '' NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"win" boolean DEFAULT false NOT NULL,
	"kills" integer DEFAULT 0 NOT NULL,
	"deaths" integer DEFAULT 0 NOT NULL,
	"assists" integer DEFAULT 0 NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"perks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats" jsonb NOT NULL,
	"created_at" integer NOT NULL,
	CONSTRAINT "personal_matches_puuid_match_id_pk" PRIMARY KEY("puuid","match_id")
);
--> statement-breakpoint
ALTER TABLE "linked_game_accounts" ADD CONSTRAINT "linked_game_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linked_game_accounts" ADD CONSTRAINT "linked_game_accounts_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_matches" ADD CONSTRAINT "personal_matches_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_matches_played_idx" ON "personal_matches" USING btree ("puuid","played_at");