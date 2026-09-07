ALTER TABLE "personal_elo_history" ADD COLUMN "ladder" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "personal_elo_seasons" ADD COLUMN "ladder" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
CREATE INDEX "personal_elo_history_match_idx" ON "personal_elo_history" USING btree ("puuid","match_id");