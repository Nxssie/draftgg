import { db, schema } from "@draftgg/db";
import { eq } from "drizzle-orm";
import { recomputeAllPersonalElo } from "../jobs/personal-sync";

// Recomputes the personal ELO ladder for every linked lol account without
// touching the Riot API: exercises the global cross-account fold path of
// personal.account.sync. Forced — the dirty check would skip a clean ladder,
// which is useless for a verification run.
const accounts = await db
  .select({ count: schema.linkedGameAccounts.gameId })
  .from(schema.linkedGameAccounts)
  .where(eq(schema.linkedGameAccounts.gameId, "lol"));

if (accounts.length === 0) {
  console.log("No linked lol accounts.");
  process.exit(0);
}

await recomputeAllPersonalElo({ force: true });

process.exit(0);
