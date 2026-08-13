-- Hand-written: schema.ts dropped the leaderboard_entries.matchday_id → matchdays(id)
-- FK (replacing it with an empty-string sentinel for the cumulative/overall row) back
-- when 0001 was generated, but the corresponding ALTER never made it into a migration
-- file — only into the Drizzle snapshot, so `db:generate` sees no diff. Every real
-- migration run (prod) still has the original 0000 shape, so leaderboard.refresh has
-- been failing FK validation on every insert of the '' sentinel row since day one.
ALTER TABLE "leaderboard_entries" DROP CONSTRAINT IF EXISTS "leaderboard_entries_matchday_id_matchdays_id_fk";--> statement-breakpoint
UPDATE "leaderboard_entries" SET "matchday_id" = '' WHERE "matchday_id" IS NULL;--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ALTER COLUMN "matchday_id" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "leaderboard_entries" ALTER COLUMN "matchday_id" SET NOT NULL;
