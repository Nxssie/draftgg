ALTER TABLE "fantasy_leagues" ADD COLUMN "league_id" text;--> statement-breakpoint
UPDATE "fantasy_leagues" SET "league_id" = (SELECT "id" FROM "leagues" WHERE "slug" = 'lec' LIMIT 1) WHERE "league_id" IS NULL AND "name" != 'TEST MSI';--> statement-breakpoint
UPDATE "fantasy_leagues" SET "league_id" = (SELECT "id" FROM "leagues" WHERE "slug" = 'msi' LIMIT 1) WHERE "league_id" IS NULL AND "name" = 'TEST MSI';--> statement-breakpoint
ALTER TABLE "fantasy_leagues" ALTER COLUMN "league_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "fantasy_leagues" ADD CONSTRAINT "fantasy_leagues_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fl_league_idx" ON "fantasy_leagues" USING btree ("league_id");
