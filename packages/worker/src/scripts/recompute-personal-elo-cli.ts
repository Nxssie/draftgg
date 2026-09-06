import { db, schema } from "@draftgg/db";
import { eq } from "drizzle-orm";
import { recomputePersonalElo } from "../jobs/personal-sync";

// Recomputes the personal ELO ladder for every linked lol account without
// touching the Riot API: exercises the fold path of personal.account.sync.
const accounts = await db
  .select()
  .from(schema.linkedGameAccounts)
  .where(eq(schema.linkedGameAccounts.gameId, "lol"));

if (accounts.length === 0) {
  console.log("No linked lol accounts.");
  process.exit(0);
}

for (const account of accounts) {
  await recomputePersonalElo(account);
}

process.exit(0);
