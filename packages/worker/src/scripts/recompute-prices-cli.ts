import { db, schema } from "@draftgg/db";
import { asc } from "drizzle-orm";
import { priceRecalcJob } from "../jobs/price-recalc";

// Walk each split's gameweeks in order, chaining price.recalc off the
// previous gameweek's now-real scores (normally gated behind a matchday
// actually finalizing, which requires locked lineups to exist).
const matchdays = await db
  .select({ id: schema.matchdays.id, splitId: schema.matchdays.splitId, gameweekNumber: schema.matchdays.gameweekNumber })
  .from(schema.matchdays)
  .orderBy(asc(schema.matchdays.splitId), asc(schema.matchdays.gameweekNumber));

const bySplit = new Map<string, typeof matchdays>();
for (const md of matchdays) {
  const list = bySplit.get(md.splitId) ?? [];
  list.push(md);
  bySplit.set(md.splitId, list);
}

for (const [, gameweeks] of bySplit) {
  for (let i = 1; i < gameweeks.length; i++) {
    const prev = gameweeks[i - 1];
    const next = gameweeks[i];
    await priceRecalcJob(next.id, prev.id);
  }
}

console.log("Done.");
process.exit(0);
